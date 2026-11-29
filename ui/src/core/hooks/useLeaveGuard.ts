import { useCallback, useEffect, useRef, useState } from 'react'
import { useOverlay } from '../overlays'

/**
 * Keeps unsaved work from being dropped silently. The editor and the create
 * form say what they hold (`setDirty('your changes to orders-dev-env')`, or
 * null once saved, cancelled or unchanged); every way of moving elsewhere
 * (another secret, another source, a view, ⌘K, a link, a dropped file) runs
 * through `guard`, which asks first while something is unsaved. Reloading or
 * closing a browser tab asks too.
 */
export function useLeaveGuard() {
  const [dirty, setDirtyState] = useState<string | null>(null)
  const dirtyRef = useRef<string | null>(null)
  const [pending, setPending] = useState<{ run: () => void } | null>(null)
  // set while a discarded action runs, so the guards inside it let it through
  const passing = useRef(false)

  const setDirty = useCallback((what: string | null) => {
    dirtyRef.current = what
    setDirtyState(what)
  }, [])

  /** Runs `fn` now, or after the person agrees to discard what is unsaved. */
  const guard = useCallback((fn: () => void) => {
    if (!dirtyRef.current || passing.current) return fn()
    setPending({ run: fn })
  }, [])

  /**
   * Carries on with what was asked, dropping the unsaved work. What is unsaved
   * is only forgotten once the editor holding it closes (it reports null as it
   * goes): if the action fails and the editor stays open, the guard still
   * protects it.
   */
  const discard = () => {
    const p = pending
    setPending(null)
    passing.current = true
    try {
      p?.run()
    } finally {
      passing.current = false
    }
  }

  /** Lets a reload go without the browser asking again: the person already chose to discard. */
  const release = useCallback(() => setDirty(null), [setDirty])

  /** Stays with the unsaved work; what was asked does not happen. */
  const keep = () => setPending(null)
  useOverlay('leave', 'question', pending !== null, { close: keep })

  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return // released just before a reload
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  return { dirty, setDirty, guard, asking: pending !== null, discard, keep, release }
}

export type LeaveGuard = ReturnType<typeof useLeaveGuard>
