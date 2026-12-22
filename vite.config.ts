import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        // Lightweight phone page opened by the "configure from phone" QR code.
        pair: resolve(import.meta.dirname, 'pair/index.html'),
      },
    },
  },
})
