import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    build: {
      // Off by default for programs that don't travel over a network, but this one gets downloaded.
      minify: true,
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'mate-evidence-utility': resolve('src/main/mate-evidence-utility.ts'),
          'engine-loader': resolve('src/main/engine-loader.ts')
        },
        output: { entryFileNames: '[name].js' }
      }
    }
  },
  preload: { build: { minify: true } },
  renderer: {
    // Ship optional piece sets as local assets so the renderer only reads the chosen set.
    build: { minify: true, assetsInlineLimit: 0 },
    // The screenshot reader loads its networks only when it needs them.
    worker: { format: 'es' },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'plyhouse-development-csp',
        apply: 'serve',
        transformIndexHtml: (html) =>
          html.replace(
            "script-src 'self';",
            "script-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*;"
          )
      }
    ]
  }
})
