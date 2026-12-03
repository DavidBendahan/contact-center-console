import type { FetchBaseQueryError } from '@reduxjs/toolkit/query'
import type { SerializedError } from '@reduxjs/toolkit'
import type { ApiErrorBody } from './types'

/**
 * One normalised error shape for the whole UI. Components never inspect raw fetch
 * errors, so "the network is down", "you are not allowed" and "the server broke"
 * are all handled the same way and rendered by the same component.
 */
export interface AppError {
  status: number | 'NETWORK' | 'UNKNOWN'
  code: string
  message: string
  fieldErrors: Record<string, string[]>
  requestId?: string
  body?: ApiErrorBody
}

function isFetchBaseQueryError(error: unknown): error is FetchBaseQueryError {
  return typeof error === 'object' && error !== null && 'status' in error
}

function isApiErrorBody(data: unknown): data is ApiErrorBody {
  return typeof data === 'object' && data !== null && 'message' in data
}

export function toAppError(error: FetchBaseQueryError | SerializedError | undefined | unknown): AppError {
  if (!error) {
    return { status: 'UNKNOWN', code: 'unknown', message: 'Something went wrong.', fieldErrors: {} }
  }

  if (isFetchBaseQueryError(error)) {
    if (error.status === 'FETCH_ERROR' || error.status === 'TIMEOUT_ERROR') {
      return {
        status: 'NETWORK',
        code: 'network_error',
        message: 'Cannot reach the server. Check your connection and try again.',
        fieldErrors: {},
      }
    }

    // A request that outlived its identity (baseApi): its outcome is unknown to this tab.
    // 'UNKNOWN' keeps an interaction draft on its key, so a retry cannot duplicate it.
    if (error.status === 'CUSTOM_ERROR' && error.error === 'identity_changed') {
      return {
        status: 'UNKNOWN',
        code: 'identity_changed',
        message: 'The signed-in user changed while this was being sent. Check before trying again.',
        fieldErrors: {},
      }
    }

    // A success status with an unreadable body (cut off by a proxy or a dropped connection):
    // the write may well have happened. 'UNKNOWN' keeps a retry on the same idempotency key.
    if (error.status === 'PARSING_ERROR' && error.originalStatus >= 200 && error.originalStatus < 300) {
      return {
        status: 'UNKNOWN',
        code: 'unreadable_response',
        message: 'The server answered, but the answer could not be read. It may have been saved.',
        fieldErrors: {},
      }
    }

    // A proxy error page (nginx 502/504 while PHP is down) is HTML, not our JSON envelope,
    // so RTK Query reports PARSING_ERROR with the real status in originalStatus.
    if (error.status === 'PARSING_ERROR') {
      return {
        status: error.originalStatus,
        code: `http_${error.originalStatus}`,
        message: defaultMessage(error.originalStatus),
        fieldErrors: {},
      }
    }

    if (typeof error.status === 'number') {
      const body = isApiErrorBody(error.data) ? error.data : undefined
      return {
        status: error.status,
        code: body?.code ?? `http_${error.status}`,
        message: body?.message ?? defaultMessage(error.status),
        fieldErrors: body?.errors ?? {},
        requestId: body?.request_id,
        body,
      }
    }
  }

  const message =
    typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? error.message
      : 'Something went wrong.'

  return { status: 'UNKNOWN', code: 'unknown', message, fieldErrors: {} }
}

function defaultMessage(status: number): string {
  if (status === 401) return 'Your session has expired. Please sign in again.'
  if (status === 403) return 'You do not have permission to do that.'
  if (status === 404) return 'That record was not found, or you no longer have access to it.'
  if (status === 409) return 'This record was changed by someone else.'
  if (status === 419) return 'Your session expired. Please refresh and try again.'
  if (status === 429) return 'Too many attempts. Please wait a moment and try again.'
  if (status === 502 || status === 503 || status === 504) return 'The server is not reachable right now. Please try again in a moment.'
  if (status >= 500) return 'The server had a problem. Please try again.'
  return 'The request could not be completed.'
}

/** The server's "you can no longer see or change this record" answers (403, 404). */
export const lostAccess = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'status' in error && (error.status === 403 || error.status === 404)
