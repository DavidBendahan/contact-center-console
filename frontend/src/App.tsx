import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { Layout } from './components/Layout'
import { LoginPage } from './features/auth/LoginPage'
import { RequireAuth } from './features/auth/RequireAuth'
import { ContactDetailPage } from './features/contacts/ContactDetailPage'
import { ContactsListPage } from './features/contacts/ContactsListPage'
import { NewContactPage } from './features/contacts/NewContactPage'

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route path="/contacts" element={<ContactsListPage />} />
        <Route path="/contacts/new" element={<NewContactPage />} />
        <Route path="/contacts/:id" element={<KeyedContactDetail />} />
      </Route>
      <Route path="*" element={<Navigate to="/contacts" replace />} />
    </Routes>
  )
}

/** A different contact id is a different page: no edit state or draft carries across. */
function KeyedContactDetail() {
  const { id } = useParams()
  return <ContactDetailPage key={id} />
}
