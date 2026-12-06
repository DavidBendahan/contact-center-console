import { useSyncExternalStore } from 'react'

export interface ToastInput {
  title: string
  body?: string
  tone?: 'success' | 'info' | 'warning' | 'error'
  /** A button (onClick) or a link (to) inside the toast, for example Undo or Open. */
  action?: { label: string; onClick?: () => void; to?: string }
  /** Milliseconds; 0 keeps it until dismissed. */
  duration?: number
}
export interface Toast extends ToastInput {
  id: number
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

/** Show a short message in the corner. Returns its id. */
export function toast(input: ToastInput): number {
  const t: Toast = { tone: 'success', duration: 4500, ...input, id: nextId++ }
  toasts = [...toasts.slice(-3), t]
  emit()
  return t.id
}


export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => toasts,
    () => toasts,
  )
}
