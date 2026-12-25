import app from '../../../package.json'

export const VERSION = app.version
export const REPO = 'https://github.com/AdminGodZ/Plyhouse'
/** A file of the newest release. electron-builder.yml sets the names. */
export const download = (file: string): string => `${REPO}/releases/latest/download/${file}`
export const blob = (path: string): string => `${REPO}/blob/master/${path}`
