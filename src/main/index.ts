import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { join, basename, extname } from 'node:path'
import { access, readFile, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { setTimeout as setTimeoutAsync } from 'node:timers/promises'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { Storage } from './storage'
import { checkEngineFile } from './engine-file'
import { EngineApprovals } from './engine-approvals'
import { EngineManager } from './engines'
import { mateEvidenceUtilityPath } from './mate-evidence-paths'
import { migrateUserData } from './migrate-user-data'
import { aboutInfo } from './about'
import { watchAway } from './away'
import { confinePage } from './confine-page'
import { isOwnLink, leadsTo } from './own-link'
import { installMenu } from './menu'
import { readPieceFolder } from './piece-folder'
import { Updates, downloadUrl } from './updates'
import { latestRelease, packageKind, updateInstaller } from './update-installer'
import { programName, regicideBinaryPath, stockfishBinaryPath } from './bundled-engines'
import type { OwnPiecesId } from '../shared/appearance'
import { MAX_GAME_TEXT } from '../shared/game-file'
import type { OwnPieces } from '../shared/own-pieces'
import type {
  EngineProfile,
  GameDocument,
  GameKind,
  Preferences,
  ReviewRequest,
  SearchRequest
} from '../shared/types'
import icon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let storage: Storage
let storageReady = false
let engines: EngineManager
let approvals: EngineApprovals
let closeAuthorized = false
let quitRequested = false
let restartToUpdate = false
/** Set from the wish to close the window until the page has heard of it. */
let unheard: AbortController | undefined
/** How long a working page takes at most to hear something. */
const HANGS_MS = 5000
const PICTURES = ['png', 'jpg', 'jpeg', 'webp']
const FIRST_UPDATE_CHECK_MS = 5000
const UPDATE_CHECK_MS = 12 * 60 * 60 * 1000
const UPDATE_RETRY_MS = 60 * 1000
const updates = new Updates({
  current: app.getVersion(),
  installer: updateInstaller(packageKind(), (percent) =>
    mainWindow?.webContents.send('plyhouse:update-progress', percent)
  ),
  latest: latestRelease,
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

function installIPC(initialized: Promise<void>, regicidePath: string): void {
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
  ipcMain.on('plyhouse:close-heard', (event) => {
    if (isTrustedSender(event)) unheard?.abort()
  })
  ipcMain.on('plyhouse:close-ready', (event) => {
    if (!isTrustedSender(event)) return
    const window = mainWindow!
    // The page has waited for the study. Its settings may still be on their way to the disk.
    void storage.settled().then(() => {
      if (mainWindow !== window) return
      closeAuthorized = true
      if (quitRequested) app.quit()
      else window.close()
    })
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
  handle('check-library', () => storage.checkLibrary())
  handle('save-game', (game: GameDocument) => storage.saveGame(game))
  handle('load-game', (id: string) => storage.loadGame(id))
  handle('delete-game', (id: string) => storage.deleteGame(id))
  handle('preferences', (preferences: Preferences) => storage.savePreferences(preferences))
  handle('import-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import game or position',
      properties: ['openFile'],
      filters: [
        {
          name: 'Games, positions and screenshots',
          extensions: ['pgn', 'pdn', 'fen', 'txt', ...PICTURES]
        },
        { name: 'Chess (PGN, FEN)', extensions: ['pgn', 'fen'] },
        { name: 'Checkers (PDN)', extensions: ['pdn'] },
        { name: 'Screenshots of a board', extensions: PICTURES }
      ]
    })
    if (result.canceled) return null
    const file = result.filePaths[0]
    const { size } = await stat(file)
    if (PICTURES.includes(extname(file).slice(1).toLowerCase())) {
      if (size > 50_000_000) throw new Error('Choose a picture smaller than 50 MB.')
      return new Uint8Array(await readFile(file))
    }
    if (size > MAX_GAME_TEXT) throw new Error('Choose a game or position file smaller than 2 MB.')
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
  handle('choose-pieces', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose a folder with chess pieces',
      properties: ['openDirectory']
    })
    return result.canceled ? null : readPieceFolder(result.filePaths[0])
  })
  handle('save-pieces', (pieces: Omit<OwnPieces, 'id'>) => storage.addPieces(pieces))
  handle('remove-pieces', (id: OwnPiecesId) => storage.removePieces(id))
  handle('add-engine', async (game: GameKind) => {
    const checkers = game === 'checkers'
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: checkers ? 'Choose a checkers engine' : 'Choose a UCI engine executable',
      properties: ['openFile'],
      ...(process.platform === 'win32'
        ? {
            filters: [
              checkers
                ? { name: 'Checkers engine', extensions: ['dll', 'exe'] }
                : { name: 'UCI engine', extensions: ['exe'] }
            ]
          }
        : {})
    })
    if (result.canceled) return null
    const path = result.filePaths[0]
    const file = checkEngineFile(path)
    if (file.library && !checkers)
      throw new Error(
        `${basename(path)} is not a chess engine for UCI. If it plays checkers, add it from a checkers board.`
      )
    // A library is only read, a program must be allowed to run.
    if (process.platform !== 'win32' && !file.library)
      await access(path, constants.X_OK).catch(() => {
        throw new Error(`${basename(path)} is not a program this computer may run.`)
      })
    const engine: EngineProfile = {
      id: randomUUID(),
      name: basename(path),
      path,
      bundled: false,
      options: {},
      ...(checkers ? { games: ['checkers' as const] } : {})
    }
    approvals.allow(path)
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
      reviewBackend: inspected.reviewBackend,
      scoreSide: inspected.scoreSide
    })
  })
  handle('update-engine', async (value: EngineProfile) => {
    const stored = storage.engine(value.id)
    const inspected = await engines.describe(stored)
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
      // An older version of the engine had it, or Plyhouse no longer offers it.
      if (!definition && Object.hasOwn(stored.options, name)) {
        delete value.options[name]
        continue
      }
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
  handle('about', () => aboutInfo(regicidePath))
  handle('open-library-folder', async () => {
    const error = await shell.openPath(join(app.getPath('userData'), 'library'))
    if (error) throw new Error(error)
  })
  handle('check-for-updates', () => updates.check())
  handle('update-notice', () => updates.notice)
  handle('get-update', getUpdate)
}

/** Asks about an engine of the library that nobody has chosen on this computer. */
async function askToStart(path: string): Promise<boolean> {
  // Signs that can't be seen could make the path look like another one.
  const shown = path.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '�')
  const { response } = await dialog.showMessageBox(mainWindow!, {
    type: 'question',
    message: `Start ${basename(shown)}?`,
    detail: `This library uses it as an engine:\n${shown}\n\nStart it only if you added it yourself. Plyhouse asks once.`,
    buttons: ['Start', 'Cancel'],
    defaultId: 1,
    cancelId: 1
  })
  return response === 0
}

/** Restarts into the downloaded update, or opens the download in the browser. */
async function getUpdate(): Promise<void> {
  const { notice } = updates
  if (notice?.action === 'restart') {
    // The window saves the open game first. The installer starts once the app really quits.
    restartToUpdate = true
    app.quit()
  } else if (notice?.action === 'download')
    await shell.openExternal(downloadUrl(packageKind(), notice.version))
}

/** For the menu. About Plyhouse also looks for updates, so it answers "Check for updates" as well. */
function showAbout(): void {
  if (!mainWindow) return createWindow(true)
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.webContents.send('plyhouse:show-about')
}

/** A page that hangs can't save or answer. Without a question, the window would stay for ever. */
async function askWhenPageHangs(window: BrowserWindow): Promise<void> {
  if (unheard) return
  const { signal } = (unheard = new AbortController())
  await setTimeoutAsync(HANGS_MS, undefined, { signal }).catch(() => undefined)
  const answer = signal.aborted
    ? undefined
    : await dialog.showMessageBox(window, {
        type: 'warning',
        message: 'Plyhouse is not responding.',
        detail: 'Wait for it, or close it and lose the changes of the last moments.',
        buttons: ['Wait', 'Close anyway'],
        defaultId: 0,
        cancelId: 0,
        signal
      })
  unheard = undefined
  if (answer?.response !== 1) return
  window.destroy()
  if (quitRequested) app.quit()
}

function createWindow(about = false): void {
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
      sandbox: true,
      // Everywhere but on macOS, Chromium would download a dictionary from Google for it.
      spellcheck: process.platform === 'darwin'
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  watchAway(mainWindow, (away) => mainWindow?.webContents.send('plyhouse:away', away))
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
    void askWhenPageHangs(mainWindow)
  })
  mainWindow.on('closed', () => {
    unheard?.abort()
    engines.dispose()
    mainWindow = null
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwnLink(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // `npm run dev` serves the page itself. Otherwise it is a file.
  const served = is.dev ? process.env.ELECTRON_RENDERER_URL : undefined
  const folder = join(__dirname, '../renderer')
  const file = join(folder, 'index.html')
  if (!served) confinePage(mainWindow.webContents, folder)
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = served ? url.startsWith(served + '/') || url === served : leadsTo(url, file)
    if (!allowed) event.preventDefault()
  })
  // The page opens About Plyhouse itself when its address says so.
  const address = served ?? pathToFileURL(file).href
  void mainWindow.loadURL(address + (about ? '#about' : ''))
}
app
  .whenReady()
  .then(async () => {
    if (!primaryInstance) return
    electronApp.setAppUserModelId('app.plyhouse.desktop')
    if (is.dev && process.platform === 'darwin') app.dock?.setIcon(icon)
    // Regicide is built per platform by `npm run build:regicide`; packages ship that one build.
    const regicidePath = app.isPackaged
      ? join(process.resourcesPath, 'engine', 'regicide', programName('regicide'))
      : regicideBinaryPath(join(app.getAppPath(), 'resources/engines/regicide'))
    storage = new Storage(join(app.getPath('userData'), 'library'), (profile) =>
      engines.availability(profile)
    )
    // Load the renderer while the library is scanned. IPC still sees only a ready library.
    const initialized = storage.initialize().then(() => {
      storageReady = true
    })
    const enginePath = app.isPackaged
      ? join(process.resourcesPath, 'engine', 'stockfish', programName('stockfish'))
      : stockfishBinaryPath(join(app.getAppPath(), 'resources/engines/stockfish'))
    approvals = new EngineApprovals(
      join(app.getPath('userData'), 'engines-allowed.json'),
      askToStart
    )
    engines = new EngineManager(
      storage,
      enginePath,
      {
        utilityPath: mateEvidenceUtilityPath(app.isPackaged, process.resourcesPath, __dirname)
      },
      regicidePath,
      undefined,
      (path) => approvals.check(path),
      () => mainWindow?.webContents.send('plyhouse:stockfish-fails', storage.engines())
    )
    installIPC(initialized, regicidePath)
    installMenu(showAbout)
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
    createWindow()
    await initialized
    if (app.isPackaged) {
      // Without a connection there is simply nothing to tell.
      const check = (): void => void updates.check().catch(() => undefined)
      setTimeout(check, FIRST_UPDATE_CHECK_MS)
      setInterval(check, UPDATE_CHECK_MS)
      setInterval(() => void updates.retry().catch(() => undefined), UPDATE_RETRY_MS)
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
