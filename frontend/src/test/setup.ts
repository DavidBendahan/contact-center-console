import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { dropAllDrafts } from '../lib/formDrafts'
import { server } from './server'

// Any request a test did not expect fails the test instead of silently hitting nothing.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
  dropAllDrafts() // form drafts live for the tab; each test starts clean
})
afterAll(() => server.close())
