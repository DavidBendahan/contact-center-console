import { screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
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

  it('stays locked after an unconfirmed save even if the next attempt is rejected (429), until a confirmed replay', async () => {
    const saved = new Map<string, typeof interaction>()
    const keys: string[] = []
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, ({ request }) => {
        const key = request.headers.get('Idempotency-Key') ?? ''
        keys.push(key)
        if (keys.length === 1) {
          saved.set(key, interaction)
          return HttpResponse.error() // committed, answer lost
        }
        if (keys.length === 2) {
          return HttpResponse.json({ message: 'Too many requests. Please slow down.', code: 'too_many_requests' }, { status: 429 })
        }
        return HttpResponse.json({ data: saved.get(key) }, { status: 200, headers: { 'Idempotent-Replayed': 'true' } })
      }),
    )
    const user = userEvent.setup()
    renderWithApp(<AddInteractionForm contactId={7} />)

    await user.type(screen.getByLabelText('Note'), 'Called back')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    await user.click(await screen.findByRole('button', { name: 'Retry' }))

    // The 429 says nothing about the first attempt: the draft must stay locked to its key.
    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument()
    expect(screen.getByText('We could not confirm this was saved.')).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Add interaction' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/already been recorded; no duplicate/)).toBeInTheDocument()
    expect(new Set(keys).size).toBe(1) // one logical submission, one key, three attempts
    expect(saved.size).toBe(1)
  })

  it('keeps an unconfirmed draft when the form is unmounted and shown again', async () => {
    server.use(http.post(`${API}/api/contacts/7/interactions`, () => HttpResponse.error()))
    function Toggle() {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setShown((v) => !v)}>
            toggle
          </button>
          {shown && <AddInteractionForm contactId={7} />}
        </>
      )
    }
    const user = userEvent.setup()
    renderWithApp(<Toggle />)

    await user.type(screen.getByLabelText('Note'), 'Promised a refund')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    await screen.findByText('We could not confirm this was saved.')

    await user.click(screen.getByRole('button', { name: 'toggle' })) // e.g. the page re-rendered without the form
    expect(screen.queryByLabelText('Note')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'toggle' }))

    expect(screen.getByLabelText('Note')).toHaveValue('Promised a refund')
    expect(screen.getByLabelText('Note')).toBeDisabled()
    expect(screen.getByText('We could not confirm this was saved.')).toBeInTheDocument()
  })

  it('stays locked when the form is unmounted and shown again WHILE the save is still in flight', async () => {
    let answer: (() => void) | null = null
    server.use(
      http.post(`${API}/api/contacts/7/interactions`, async () => {
        await new Promise<void>((resolve) => (answer = resolve)) // a slow connection
        return HttpResponse.json({ data: interaction }, { status: 201 })
      }),
    )
    function Toggle() {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setShown((v) => !v)}>
            toggle
          </button>
          {shown && <AddInteractionForm contactId={7} />}
        </>
      )
    }
    const user = userEvent.setup()
    renderWithApp(<Toggle />)

    await user.type(screen.getByLabelText('Note'), 'Called back')
    await user.click(screen.getByRole('button', { name: 'Add interaction' }))
    await user.click(screen.getByRole('button', { name: 'toggle' })) // navigate away mid-save
    await user.click(screen.getByRole('button', { name: 'toggle' })) // and back

    // A fresh component instance, but the store knows the save is still in flight.
    expect(screen.getByLabelText('Note')).toBeDisabled()
    expect(screen.getByLabelText('Note')).toHaveValue('Called back')
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()

    await waitFor(() => expect(answer).not.toBeNull())
    answer!()
    await waitFor(() => expect(screen.getByLabelText('Note')).toHaveValue(''))
    expect(screen.getByLabelText('Note')).toBeEnabled()
  })
})
