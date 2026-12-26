import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { join, basename } from 'node:path'
import { access, readFile, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { Storage } from './storage'
import { EngineManager } from './engines'
import { mateEvidenceUtilityPath } from './mate-evidence-paths'
import { migrateUserData } from './migrate-user-data'
import { installMenu } from './menu'
import { Updates, downloadUrl } from './updates'
import { latestVersion, packageKind, updateInstaller } from './update-installer'
import { isRegicide, regicideBinaryPath, regicideUnavailable } from './bundled-engines'
import type {
  EngineProfile,
  GameDocument,
  Preferences,
  ReviewRequest,
  SearchRequest
} from '../shared/types'
import icon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let storage: Storage
let storageReady = false
let engines: EngineManager
let closeAuthorized = false
let quitRequested = false
let restartToUpdate = false
const FIRST_UPDATE_CHECK_MS = 5000
const UPDATE_CHECK_MS = 12 * 60 * 60 * 1000
const updates = new Updates({
  current: app.getVersion(),
  installer: updateInstaller(packageKind()),
  latest: latestVersion,
  announce: (notice) => mainWindow?.webContents.send('plyhouse:update-notice', notice)
})
if (process.env.PLYHOUSE_USER_DATA) app.setPath('userData', process.env.PLYHOUSE_USER_DATA)
else {
  try {
    migrateUserData(app.getPath('appData'), app.getPath('userData'))
  } catch (error) {
    // The old library stays where it was; the app starts with an empty one.
    console.error('Could not move the Chessium library to Plyhouse:', error)
  }
}
// Two copies would write the same library over each other. The lock belongs to the user data folder,
// so it comes after the folder is settled.
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

/** Only the main window's top-level frame may call the privileged IPC API. */
function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return (
    !!mainWindow &&
    event.sender === mainWindow.webContents &&
    event.senderFrame === event.sender.mainFrame
  )
}

function installIPC(initialized: Promise<void>): void {
  ipcMain.on('plyhouse:checkpoint', (event, game: GameDocument) => {
    try {
      if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
      // This is the only synchronous storage call. Never block it on startup I/O.
      if (!storageReady) throw new Error('The library is still loading.')
      storage.checkpoint(game)
      event.returnValue = { ok: true }
    } catch (error) {
      event.returnValue = { ok: false, error: String(error) }
    }
  })
  ipcMain.on('plyhouse:close-ready', (event) => {
    if (!isTrustedSender(event)) return
    closeAuthorized = true
    if (quitRequested) app.quit()
    else mainWindow!.close()
  })
  // The renderer kept the window open (a failed save the user chose not to discard),
  // so a quit that asked it to close is over; a later window close must not quit.
  ipcMain.on('plyhouse:close-cancelled', (event) => {
    if (isTrustedSender(event)) quitRequested = restartToUpdate = false
  })
  const handle = (name: string, action: (...args: never[]) => unknown): void => {
    ipcMain.handle(`plyhouse:${name}`, async (event, ...args) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender.')
      await initialized
      return action(...(args as never[]))
    })
  }
  handle('bootstrap', () => storage.bootstrap())
  handle('save-game', (game: GameDocument) => storage.saveGame(game))
  handle('load-game', (id: string) => storage.loadGame(id))
  handle('delete-game', (id: string) => storage.deleteGame(id))
  handle('preferences', (preferences: Preferences) => storage.savePreferences(preferences))
  handle('import-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import game or position',
      properties: ['openFile'],
      filters: [
        { name: 'Games and positions', extensions: ['pgn', 'pdn', 'fen', 'txt'] },
        { name: 'Chess (PGN, FEN)', extensions: ['pgn', 'fen'] },
        { name: 'Checkers (PDN)', extensions: ['pdn'] }
      ]
    })
    if (result.canceled) return null
    const file = result.filePaths[0]
    if ((await stat(file)).size > 2_000_000)
      throw new Error('Choose a game or position file smaller than 2 MB.')
    return readFile(file, 'utf8')
  })
  handle('export-file', async (text: string, title: string, format: unknown = 'PGN') => {
    if (typeof text !== 'string' || text.length > 10_000_000 || typeof title !== 'string')
      throw new Error('Invalid game export.')
    if (format !== 'PGN' && format !== 'PDN') throw new Error('Unknown game file format.')
    const extension = format.toLowerCase()
    const name = title.replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 80) || 'plyhouse-game'
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: `Export ${format}`,
      defaultPath: `${name}.${extension}`,
      filters: [
        { name: format === 'PDN' ? 'Checkers game' : 'Chess game', extensions: [extension] }
      ]
    })
    if (result.canceled || !result.filePath) return false
    await writeFile(result.filePath, text, 'utf8')
    return true
  })
  handle('choose-folder', async (title: unknown) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: typeof title === 'string' && title.length <= 200 ? title : 'Choose a folder',
      properties: ['openDirectory']
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  handle('add-engine', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose a UCI engine executable',
      properties: ['openFile'],
      ...(process.platform === 'win32'
        ? { filters: [{ name: 'UCI engine', extensions: ['exe'] }] }
        : {})
    })
    if (result.canceled) return null
    const path = result.filePaths[0]
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    const engine: EngineProfile = {
      id: randomUUID(),
      name: basename(path),
      path,
      bundled: false,
      options: {}
    }
    const inspected = await engines.inspect(engine)
    return storage.updateEngine(inspected)
  })
  handle('inspect-engine', async (id: string) => {
    const inspected = await engines.inspect(storage.engine(id))
    const current = storage.engine(id)
    return storage.updateEngine({
      ...current,
      name: inspected.name,
      availableOptions: inspected.availableOptions,
      reviewBackend: inspected.reviewBackend
    })
  })
  handle('update-engine', async (value: EngineProfile) => {
    const stored = storage.engine(value.id)
    const inspected = await engines.inspect(stored)
    if (
      !value.options ||
      typeof value.options !== 'object' ||
      Object.keys(value.options).length > 100
    )
      throw new Error('Invalid engine options.')
    for (const [name, option] of Object.entries(value.options)) {
      if (
        /[\r\n\0]/.test(name + String(option)) ||
        name.length > 100 ||
        String(option).length > 1000 ||
        !['string', 'number', 'boolean'].includes(typeof option)
      )
        throw new Error('Invalid engine option.')
      const definition = inspected.availableOptions?.find((item) => item.name === name)
      if (!definition || definition.type === 'button')
        throw new Error(`Unsupported engine option: ${name}`)
      if (
        definition.type === 'spin' &&
        (!Number.isInteger(option) ||
          Number(option) < (definition.min ?? 0) ||
          Number(option) > (definition.max ?? 4096))
      )
        throw new Error(
          `${name} must be between ${definition.min ?? 0} and ${definition.max ?? 4096}.`
        )
      if (definition.type === 'combo' && !definition.values?.includes(String(option)))
        throw new Error(`Choose a supported ${name} value.`)
    }
    // Settings changes used to dispose every engine, silently cancelling a running review.
    engines.restartInteractiveSearches()
    return storage.updateEngine({ ...inspected, options: value.options })
  })
  handle('remove-engine', async (id: string) => {
    engines.restartInteractiveSearches()
    await storage.removeEngine(id)
  })
  handle('search', (request: SearchRequest) =>
    engines.search(request, (update) =>
      mainWindow?.webContents.send('plyhouse:engine-update', update)
    )
  )
  handle('cancel-search', (channel: SearchRequest['channel']) => {
    if (!['live', 'play', 'review'].includes(channel)) throw new Error('Invalid search channel.')
    engines.cancel(channel)
  })
  handle('review', (request: ReviewRequest) =>
    engines.review(request, (progress) =>
      mainWindow?.webContents.send('plyhouse:review-progress', progress)
    )
  )
  handle('cancel-review', (id: string) => engines.cancelReview(id))
  handle('update-notice', () => updates.notice)
  handle('get-update', getUpdate)
}

/** Restarts into the downloaded update, or opens the download in the browser. */
async function getUpdate(): Promise<void> {
  if (updates.notice?.action === 'restart') {
    // The window saves the open game first. The installer starts once the app really quits.
    restartToUpdate = true
    app.quit()
  } else await shell.openExternal(downloadUrl(packageKind()))
}

/** "Check for updates" in the menu always answers, unlike the quiet checks. */
async function checkForUpdates(): Promise<void> {
  const show = async (message: string, detail: string, action?: string): Promise<void> => {
    const options = {
      message,
      detail,
      buttons: action ? [action, 'Later'] : ['OK'],
      defaultId: 0,
      cancelId: action ? 1 : 0,
      noLink: true
    }
    const { response } = mainWindow
      ? await dialog.showMessageBox(mainWindow, options)
      : await dialog.showMessageBox(options)
    if (action && response === 0) await getUpdate()
  }
  try {
    const result = await updates.check()
    if (result.state === 'current')
      await show('Plyhouse is up to date', `You have version ${app.getVersion()}, the newest one.`)
    else if (result.state === 'downloading')
      await show(
        `Plyhouse ${result.version} is downloading`,
        'It installs by itself when you quit Plyhouse.'
      )
    else if (result.state === 'ready')
      await show(
        `Plyhouse ${result.version} is ready`,
        'Restart now, or it installs when you quit Plyhouse.',
        'Restart now'
      )
    else
      await show(
        `Plyhouse ${result.version} is available`,
        `You have version ${app.getVersion()}.`,
        'Download'
      )
  } catch {
    await show(
      'Plyhouse could not check for updates',
      'Check your internet connection and try again.'
    )
  }
}
function createWindow(): void {
  closeAuthorized = false
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 980,
    minWidth: 1000,
    minHeight: 700,
    title: 'Plyhouse',
    icon,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 12 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('close', (event) => {
    if (
      closeAuthorized ||
      !mainWindow ||
      mainWindow.webContents.isCrashed() ||
      mainWindow.webContents.isLoadingMainFrame()
    )
      return
    event.preventDefault()
    mainWindow.webContents.send('plyhouse:request-close')
  })
  mainWindow.on('closed', () => {
    engines.dispose()
    mainWindow = null
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed =
      is.dev && process.env.ELECTRON_RENDERER_URL
        ? url.startsWith(process.env.ELECTRON_RENDERER_URL + '/') ||
          url === process.env.ELECTRON_RENDERER_URL
        : url === pathToFileURL(join(__dirname, '../renderer/index.html')).href
    if (!allowed) event.preventDefault()
  })
  if (is.dev && process.env.ELECTRON_RENDERER_URL)
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}
app
  .whenReady()
  .then(async () => {
    if (!primaryInstance) return
    electronApp.setAppUserModelId('app.plyhouse.desktop')
    if (is.dev && process.platform === 'darwin') app.dock?.setIcon(icon)
    // Regicide is built per platform by `npm run build:regicide`; packages ship that one build.
    const regicidePath = app.isPackaged
      ? join(
          process.resourcesPath,
          'engine',
          'regicide',
          process.platform === 'win32' ? 'regicide.exe' : 'regicide'
        )
      : regicideBinaryPath(join(app.getAppPath(), 'resources/engines/regicide'))
    storage = new Storage(join(app.getPath('userData'), 'library'), (profile) =>
      isRegicide(profile) ? regicideUnavailable(regicidePath) : undefined
    )
    // Load the renderer while the library is scanned. IPC still sees only a ready library.
    const initialized = storage.initialize().then(() => {
      storageReady = true
    })
    const enginePath = app.isPackaged
      ? join(process.resourcesPath, 'engine', 'stockfish-19-single.js')
      : join(app.getAppPath(), 'node_modules/stockfish/bin/stockfish-19-single.js')
    engines = new EngineManager(
      storage,
      enginePath,
      {
        utilityPath: mateEvidenceUtilityPath(app.isPackaged, process.resourcesPath, __dirname)
      },
      regicidePath
    )
    installIPC(initialized)
    installMenu(() => void checkForUpdates())
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
    createWindow()
    await initialized
    if (app.isPackaged) {
      // Without a connection there is simply nothing to tell.
      const check = (): void => void updates.check().catch(() => undefined)
      setTimeout(check, FIRST_UPDATE_CHECK_MS)
      setInterval(check, UPDATE_CHECK_MS)
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  .catch((error) => {
    mainWindow?.destroy()
    dialog.showErrorBox('Plyhouse could not start', String(error))
    app.quit()
  })
app.on('before-quit', () => {
  quitRequested = true
  engines?.dispose()
})
app.on('will-quit', () => {
  if (!restartToUpdate) return
  // The new version may start before this one is gone. It would quit again over the lock.
  app.releaseSingleInstanceLock()
  updates.installAndRestart()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
