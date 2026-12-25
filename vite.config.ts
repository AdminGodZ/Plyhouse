// Renderer-only entry point for shadcn tooling and browser previews.
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': resolve('src/renderer/src'), '@renderer': resolve('src/renderer/src') } }
})
