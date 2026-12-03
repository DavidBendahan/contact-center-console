import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../../test/server'
import { renderWithApp } from '../../test/render'
import { InteractionTimeline } from './InteractionTimeline'
import { interactionsApi } from './interactionsApi'

const item = (n: number) => ({
  id: n, contact_id: 7, type: 'phone', timestamp: `2026-12-0${n}T10:00:00Z`, note: `note ${n}`,
  created_by: { id: 2, name: 'Noa Cohen' }, created_at: `2026-12-0${n}T10:00:00Z`,
})

/** A tiny keyset server: newest first, two per page, the cursor is the last id shown. */
function useTimelineServer(ids: () => number[]) {
  server.use(
    http.get(`${API}/api/contacts/7/interactions`, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor')
      const all = [...ids()].sort((a, b) => b - a)
      const start = cursor === null ? 0 : all.indexOf(Number(cursor)) + 1
      const page = all.slice(start, start + 2)
      const more = start + 2 < all.length
      return HttpResponse.json({ data: page.map(item), meta: { next_cursor: more ? String(page[page.length - 1]) : null, per_page: 2 } })
    }),
  )
}

describe('InteractionTimeline', () => {
  it('when a refreshed page now ends elsewhere, later pages are rebuilt instead of leaving a silent gap', async () => {
    let ids = [1, 2, 3, 4]
    useTimelineServer(() => ids)
    const user = userEvent.setup()
    const { store } = renderWithApp(<InteractionTimeline contactId={7} />)

    expect(await screen.findByText('note 4')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    expect(await screen.findByText('note 1')).toBeInTheDocument() // pages: [4,3] [2,1]

    ids = [1, 2, 3, 4, 5] // someone else logged an interaction
    store.dispatch(interactionsApi.util.invalidateTags([{ type: 'Interactions', id: 7 }])) // e.g. focus refetch

    // The head is now [5,4]. Its old continuation [2,1] would skip 3, so it is dropped.
    expect(await screen.findByText('note 5')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Load older' }))
    expect(await screen.findByText('note 3')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Load older' }))
    expect(await screen.findByText('note 1')).toBeInTheDocument()
    const shown = screen.getAllByText(/^note \d$/).map((el) => el.textContent)
    expect(shown).toEqual(['note 5', 'note 4', 'note 3', 'note 2', 'note 1'])
  })
})
