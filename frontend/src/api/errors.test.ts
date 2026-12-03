import { describe, expect, it } from 'vitest'
import { toAppError } from './errors'

describe('toAppError', () => {
  it('turns a proxy error page (HTML, not JSON) into a clear "server not reachable" error', () => {
    const error = toAppError({ status: 'PARSING_ERROR', originalStatus: 504, data: '<html>504 Gateway Time-out</html>', error: 'SyntaxError' })

    expect(error.status).toBe(504)
    expect(error.message).toMatch(/not reachable/)
  })

  it('keeps the server message and field errors from our JSON envelope', () => {
    const error = toAppError({
      status: 422,
      data: { message: 'The name field is required.', code: 'validation_failed', errors: { name: ['Required.'] }, request_id: 'r1' },
    })

    expect(error).toMatchObject({ status: 422, code: 'validation_failed', fieldErrors: { name: ['Required.'] }, requestId: 'r1' })
  })

  it('treats a success status with an unreadable body as "may have been saved", not as a rejection', () => {
    const error = toAppError({ status: 'PARSING_ERROR', originalStatus: 201, data: '{"data":{"id":', error: 'SyntaxError' })

    expect(error.status).toBe('UNKNOWN') // AddInteractionForm keeps the draft locked to its key
  })

  it('reports a request that outlived its identity as "outcome unknown", with a clear message', () => {
    const error = toAppError({ status: 'CUSTOM_ERROR', error: 'identity_changed', data: { code: 'identity_changed' } })

    expect(error).toMatchObject({ status: 'UNKNOWN', code: 'identity_changed' })
    expect(error.message).toMatch(/signed-in user changed/)
  })
})
