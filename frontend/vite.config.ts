/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The API is reached through the dev-server proxy so the browser only ever talks to one
// origin. That keeps Sanctum's cookie-based SPA auth simple: no CORS, no third-party cookies.
const apiTarget = process.env.VITE_PROXY_TARGET ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/sanctum': { target: apiTarget, changeOrigin: false },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Absolute base URL in tests so Node's fetch (and MSW) can resolve requests.
    env: { VITE_API_URL: 'http://api.test' },
    css: false,
  },
})
