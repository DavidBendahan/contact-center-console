import { authApi } from '../features/auth/authApi'
import { identityCheckStarted } from '../features/auth/sessionEvents'
import { IDENTITY_CHANNEL } from './sessionListener'
import type { AppStore } from './store'

/**
 * Keeps this tab's idea of "who is signed in" in step with the session cookie, which all
 * tabs share. When another tab logs in or out it posts on a BroadcastChannel; this tab
 * hides its protected screens and asks the server again (/auth/me). If the answer is a different user, or no user,
 * sessionListener clears everything that belonged to the previous identity.
 *
 * The /auth/me subscription in RequireAuth also refetches on window focus and reconnect
 * (setupListeners), which covers browsers without BroadcastChannel.
 *
 * Returns a cleanup function.
 */
export function startIdentitySync(store: AppStore): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(IDENTITY_CHANNEL)
  channel.onmessage = () => {
    store.dispatch(identityCheckStarted())
    void store.dispatch(authApi.endpoints.me.initiate(undefined, { forceRefetch: true, subscribe: false }))
  }
  return () => channel.close()
}
