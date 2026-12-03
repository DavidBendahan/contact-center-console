import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { makeStore, type RootState } from '../app/store'
import type { User } from '../api/types'

export const agentUser: User = { id: 2, name: 'Noa Cohen', email: 'agent@example.com', role: 'agent' }
export const teamLeadUser: User = { id: 1, name: 'Tamar Levi', email: 'lead@example.com', role: 'team_lead' }

/** Renders with a real store and router, starting signed in as `user`. */
export function renderWithApp(ui: ReactElement, { user = agentUser, route = '/', path = '*' }: { user?: User; route?: string; path?: string } = {}) {
  const store = makeStore({ auth: { user, status: 'authenticated', epoch: 0, meEpochs: {} } } as Partial<RootState>)
  const result = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path={path} element={ui} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, ...result }
}
