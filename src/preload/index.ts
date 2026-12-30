import { contextBridge, ipcRenderer } from 'electron'
import type {
  PlyhouseAPI,
  EngineProfile,
  EngineUpdate,
  ReviewProgress,
  UpdateNotice
} from '../shared/types'

// Asked for before the page starts, so Home doesn't have to wait for the library.
const library: ReturnType<PlyhouseAPI['bootstrap']> = ipcRenderer.invoke('plyhouse:bootstrap')
library.catch(() => {})

// Listens from the start and for good, so a page that never started or broke can still be closed.
let beforeClose: (() => Promise<void>) | undefined
ipcRenderer.on('plyhouse:request-close', () => {
  ipcRenderer.send('plyhouse:close-heard')
  void Promise.resolve(beforeClose?.()).then(
    () => ipcRenderer.send('plyhouse:close-ready'),
    () => ipcRenderer.send('plyhouse:close-cancelled')
  )
})

const api: PlyhouseAPI = {
  platform: process.platform,
  checkpointGame: (game) => {
    const result = ipcRenderer.sendSync('plyhouse:checkpoint', game)
    if (!result?.ok) throw new Error(result?.error || 'Could not save the last position.')
  },
  onCloseRequested: (callback) => {
    beforeClose = callback
    return () => {
      if (beforeClose === callback) beforeClose = undefined
    }
  },
  bootstrap: () => library,
  checkLibrary: () => ipcRenderer.invoke('plyhouse:check-library'),
  saveGame: (game) => ipcRenderer.invoke('plyhouse:save-game', game),
  loadGame: (id) => ipcRenderer.invoke('plyhouse:load-game', id),
  deleteGame: (id) => ipcRenderer.invoke('plyhouse:delete-game', id),
  importFile: () => ipcRenderer.invoke('plyhouse:import-file'),
  exportFile: (text, title, format) =>
    ipcRenderer.invoke('plyhouse:export-file', text, title, format),
  savePreferences: (preferences) => ipcRenderer.invoke('plyhouse:preferences', preferences),
  choosePieces: () => ipcRenderer.invoke('plyhouse:choose-pieces'),
  savePieces: (pieces) => ipcRenderer.invoke('plyhouse:save-pieces', pieces),
  removePieces: (id) => ipcRenderer.invoke('plyhouse:remove-pieces', id),
  addEngine: (game) => ipcRenderer.invoke('plyhouse:add-engine', game),
  chooseFolder: (title) => ipcRenderer.invoke('plyhouse:choose-folder', title),
  updateEngine: (engine) => ipcRenderer.invoke('plyhouse:update-engine', engine),
  removeEngine: (id) => ipcRenderer.invoke('plyhouse:remove-engine', id),
  inspectEngine: (id) => ipcRenderer.invoke('plyhouse:inspect-engine', id),
  search: (request) => ipcRenderer.invoke('plyhouse:search', request),
  cancelSearch: (channel) => ipcRenderer.invoke('plyhouse:cancel-search', channel),
  review: (request) => ipcRenderer.invoke('plyhouse:review', request),
  cancelReview: (id) => ipcRenderer.invoke('plyhouse:cancel-review', id),
  onEngineUpdate: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, update: EngineUpdate): void =>
      callback(update)
    ipcRenderer.on('plyhouse:engine-update', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:engine-update', listener)
    }
  },
  onReviewProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ReviewProgress): void =>
      callback(progress)
    ipcRenderer.on('plyhouse:review-progress', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:review-progress', listener)
    }
  },
  onStockfishFails: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, engines: EngineProfile[]): void =>
      callback(engines)
    ipcRenderer.on('plyhouse:stockfish-fails', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:stockfish-fails', listener)
    }
  },
  onAway: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, away: boolean): void => callback(away)
    ipcRenderer.on('plyhouse:away', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:away', listener)
    }
  },
  about: () => ipcRenderer.invoke('plyhouse:about'),
  onShowAbout: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('plyhouse:show-about', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:show-about', listener)
    }
  },
  openLibraryFolder: () => ipcRenderer.invoke('plyhouse:open-library-folder'),
  checkForUpdates: () => ipcRenderer.invoke('plyhouse:check-for-updates'),
  updateNotice: () => ipcRenderer.invoke('plyhouse:update-notice'),
  getUpdate: () => ipcRenderer.invoke('plyhouse:get-update'),
  onUpdateNotice: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, notice: UpdateNotice): void =>
      callback(notice)
    ipcRenderer.on('plyhouse:update-notice', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:update-notice', listener)
    }
  },
  onUpdateProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, percent: number): void => callback(percent)
    ipcRenderer.on('plyhouse:update-progress', listener)
    return () => {
      ipcRenderer.removeListener('plyhouse:update-progress', listener)
    }
  }
}
contextBridge.exposeInMainWorld('api', api)
