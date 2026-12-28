import { session, type WebContents } from 'electron'

/**
 * What the page may do. It shows games, names and pictures from strangers. Should one of them ever
 * manage to run a script there, it finds no files, no network and no devices.
 */
export function confinePage(page: WebContents, folder: string): void {
  // A page from a file may read every other file of the computer, whatever its policy says.
  page.session.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, ({ url }, answer) =>
    answer({ cancel: !url.startsWith(folder) })
  )
  // For "Copy". Without an answer, Electron grants everything: camera, microphone, clipboard.
  const allowed = 'clipboard-sanitized-write'
  page.session.setPermissionRequestHandler((_, permission, answer) =>
    answer(permission === allowed)
  )
  page.session.setPermissionCheckHandler((_, permission) => permission === allowed)
  // The page's policy blocks every connection but WebRTC, which gets a proxy that isn't there.
  page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  void page.session.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:9',
    proxyBypassRules: '<-loopback>'
  })
}

/** For the app's own requests, which the page has no part in. The updater uses the same one. */
export const network = (): Electron.Session =>
  session.fromPartition('electron-updater', { cache: false })
