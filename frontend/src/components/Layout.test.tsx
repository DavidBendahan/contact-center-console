import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { API, server } from '../test/server'
import { renderWithApp } from '../test/render'
import { Layout } from './Layout'

describe('Layout sign-out', () => {
  it('does not pretend to have signed out when the server did not confirm it', async () => {
    server.use(http.post(`${API}/api/auth/logout`, () => HttpResponse.error()))
    const user = userEvent.setup()
    const { store } = renderWithApp(<Layout />)

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByText(/Sign-out could not be confirmed/)).toBeInTheDocument()
    expect(store.getState().auth.status).toBe('authenticated')
  })
})
