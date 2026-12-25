import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://plyhouse.admingod.ch',
  output: 'static',
  devToolbar: { enabled: false },
  // Keep the space where a line breaks before or after a link, as HTML does.
  compressHTML: true,
  // The stylesheet goes into the page: no request holds up the first paint.
  build: { inlineStylesheets: 'always' },
  vite: {
    // The pieces, board colors, icon and screenshots are read from the app's own folders.
    server: { fs: { allow: ['..'] } },
    // The piece sets stay files of their own. Inlined, all eleven would load with the page.
    build: { assetsInlineLimit: (path) => (path.endsWith('.svg') ? false : undefined) }
  }
})
