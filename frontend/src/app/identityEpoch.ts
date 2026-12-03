/**
 * A counter that moves on every identity boundary: sign-in, sign-out, session expiry, and
 * any sign that the shared session cookie may now belong to someone else.
 *
 * The invariant it serves: a request belongs to the identity, and the epoch, it started in.
 * baseApi stamps each request with both; an answer that arrives after the epoch has moved
 * is discarded before it reaches the cache, and mutation follow-ups check it too. Kept
 * outside Redux on purpose: it must be readable synchronously by the API layer, which the
 * store itself depends on.
 */
let epoch = 0

export const currentIdentityEpoch = (): number => epoch

export function advanceIdentityEpoch(): void {
  epoch += 1
}
