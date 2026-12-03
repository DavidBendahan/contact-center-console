import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../../test/server'
import { renderWithApp } from '../../test/render'
import { AddInteractionForm } from './AddInteractionForm'

const interaction = {
  id: 99, contact_id: 7, type: 'phone', timestamp: '2026-12-03T10:00:00Z', note: 'Called back',
  created_by: { id: 2, name: 'Noa Cohen' }, created_at: '2026-12-03T10:00:00Z',
}

describe('AddInteractionForm', () => {
  it('when the save cannot be confirmed, locks the draft and retries with the same key; no duplicate', async () => {
    // The server really does save the first request; only its response is lost.
    const saved = new Map<string, typeof interaction>()
    const keys: string[] = []
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, ({ request }) => {
        const key = request.headers.get('Idempotency-Key') ?? ''
        keys.push(key)
        if (saved.has(key)) return HttpResponse.json({ data: saved.get(key) }, { status: 200, headers: { 'Idempotent-Replayed': 'true' } })
        saved.set(key, interaction)
        return HttpResponse.error() // committed, but the connection dropped before the answer
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<AddInteractionForm contactId={7} />)

    await user.type(screen.getByLabelText('Note'), 'Called back')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))

    // Not "not saved": the outcome is unknown, and the draft cannot be edited into a new note.
    expect(await screen.findByText('We could not confirm this was saved.')).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText(/already been recorded; no duplicate/)).toBeInTheDocument()
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(keys[1]).toBe(keys[0])
    expect(saved.size).toBe(1)
    expect(screen.getByLabelText('Note')).toHaveValue('')
  })

  it('after a definite rejection the agent edits and resubmits with a new key, as a new request', async () => {
    const keys: string[] = []
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key') ?? '')
        return keys.length === 1
          ? HttpResponse.json({ message: 'Invalid.', code: 'validation_failed', errors: { note: ['The note is too vague.'] } }, { status: 422 })
          : HttpResponse.json({ data: interaction }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<AddInteractionForm contactId={7} />)

    await user.type(screen.getByLabelText('Note'), 'Hi')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    expect(await screen.findByText('The note is too vague.')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Note'), ', called about the invoice')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()

    expect(keys[1]).not.toBe(keys[0])
  })
})
