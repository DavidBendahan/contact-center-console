import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../../test/server'
import { renderWithApp } from '../../test/render'
import { AddInteractionForm } from './AddInteractionForm'

const created = {
  data: { id: 99, contact_id: 7, type: 'phone', timestamp: '2026-12-03T10:00:00Z', note: 'Called back', created_by: { id: 2, name: 'Noa Cohen' }, created_at: '2026-12-03T10:00:00Z' },
}

describe('AddInteractionForm', () => {
  it('retries a failed save with the same Idempotency-Key, so the call cannot be logged twice', async () => {
    const keys: (string | null)[] = []
    let attempt = 0
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'))
        attempt += 1
        // First attempt: the connection drops. The server may or may not have saved it.
        if (attempt === 1) return HttpResponse.error()
        return HttpResponse.json(created, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<AddInteractionForm contactId={7} />)

    await user.type(screen.getByLabelText('Note'), 'Called back')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server')
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toHaveValue('')
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(keys[1]).toBe(keys[0])
  })

  it('uses a new key once the agent edits the draft, because that is a different interaction', async () => {
    const keys: (string | null)[] = []
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'))
        return keys.length === 1 ? HttpResponse.error() : HttpResponse.json(created, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<AddInteractionForm contactId={7} />)

    await user.type(screen.getByLabelText('Note'), 'First draft')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    await screen.findByRole('alert')

    await user.type(screen.getByLabelText('Note'), ', corrected')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    await screen.findByText('Saved.')

    expect(keys[1]).not.toBe(keys[0])
  })
})
