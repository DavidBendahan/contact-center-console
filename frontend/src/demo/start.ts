import { setupWorker } from 'msw/browser'
import { handlers, loadSeed } from './handlers'

/** Starts the in-browser API before the app renders (demo builds only). */
export async function startDemo(): Promise<void> {
  const seed = await import('./seed.json')
  loadSeed(seed.default as Parameters<typeof loadSeed>[0])
  await setupWorker(...handlers).start({
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
    quiet: true,
  })
}
