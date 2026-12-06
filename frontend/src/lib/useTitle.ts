import { useEffect } from 'react'

/** The browser tab says where you are ("Orlo Rice · Squaretalk"), handy with many tabs open. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · Squaretalk` : 'Squaretalk · Contact Center'
  }, [title])
}
