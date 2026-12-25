import app from '../../../package.json'

export const VERSION = app.version
export const REPO = 'https://github.com/AdminGodZ/Plyhouse'
export const RELEASE_PAGE = `${REPO}/releases/latest`
export const blob = (path: string): string => `${REPO}/blob/master/${path}`
