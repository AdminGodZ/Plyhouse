import { app, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'

const REPOSITORY = 'https://github.com/AdminGodZ/Plyhouse'

/**
 * The application menu. Electron's default menu links to Electron's own website under Help and
 * offers Reload, which would drop unsaved work, so Plyhouse replaces it. On Windows and Linux the
 * menu bar stays hidden until Alt is pressed.
 */
export function installMenu(checkForUpdates: () => void): void {
  const mac = process.platform === 'darwin'
  const resources = app.isPackaged ? process.resourcesPath : app.getAppPath()
  const license = join(resources, app.isPackaged ? 'LICENSE.txt' : 'LICENSE')
  const notices = join(resources, 'THIRD_PARTY_NOTICES.md')
  app.setAboutPanelOptions({
    applicationName: 'Plyhouse',
    applicationVersion: app.getVersion(),
    copyright: 'Copyright © 2026 Plyhouse contributors · MIT License',
    website: REPOSITORY
  })
  const update = { label: 'Check for updates…', click: checkForUpdates }
  const help: MenuItemConstructorOptions[] = [
    ...(mac
      ? []
      : [
          { role: 'about' as const, label: 'About Plyhouse' },
          update,
          { type: 'separator' as const }
        ]),
    { label: 'Plyhouse on GitHub', click: () => void shell.openExternal(REPOSITORY) },
    {
      label: 'Report a problem',
      click: () => void shell.openExternal(`${REPOSITORY}/issues/new`)
    },
    { type: 'separator' },
    { label: 'Plyhouse license (MIT)', click: () => void shell.openPath(license) },
    { label: 'Third-party notices', click: () => void shell.openPath(notices) }
  ]
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: 'Plyhouse',
            submenu: [
              { role: 'about' as const, label: 'About Plyhouse' },
              update,
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const, label: 'Hide Plyhouse' },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const, label: 'Quit Plyhouse' }
            ]
          }
        ]
      : [{ label: 'File', submenu: [{ role: 'quit' as const, label: 'Exit' }] }]),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged
          ? []
          : [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }])
      ]
    },
    {
      label: 'Window',
      submenu: mac
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }]
    },
    { role: 'help', submenu: help }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
