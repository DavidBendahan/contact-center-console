import { createAction } from '@reduxjs/toolkit'

// Lives in its own module so the API layer can announce "the session is gone" without
// importing the auth slice, which itself depends on the API layer.
export const sessionExpired = createAction('auth/sessionExpired')

/** Another tab logged in or out: hide protected screens until /auth/me answers again. */
export const identityCheckStarted = createAction('auth/identityCheckStarted')
