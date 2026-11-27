import { useCallback, useEffect, useRef, useState } from 'react'
import { onCommand } from '../commands'
import { desktopAuthenticate, desktopCanAuthenticate, inDesktop } from '../desktop'
import { useOverlay } from '../overlays'
import { endSession, signedIn, signInWithPasskey } from '../passkey'
import { requestRefresh } from '../refresh'

const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const

/**
 * Locks the ui: after `minutes` without input (0 = never), or on demand
 * (lock(), the 'lock' command). While locked, <html data-locked> lets the
 * skin hide everything but its lock screen; the page stays as it was
 * underneath, so an open editor keeps its draft. In the mac app unlocking
 * asks for Touch ID or the login password. In a browser signed in with a
 * passkey, locking ends the session on the core (nothing can call the api
 * until you unlock) and unlocking signs in with a passkey again; the other
 * tabs, which share the session, lock and unlock with it. Without passkeys
 * (a -demo, -passkeys=false) the lock only hides the screen.
 */
export function useLock(minutes: number) {
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** this lock ended the session, so unlocking needs a passkey; null while the core is asked */
  const [passkey, setPasskey] = useState<boolean | null>(false)
  const timer = useRef<number | undefined>(undefined)
  const channel = useRef<BroadcastChannel | null>(null)
  const secure = desktopCanAuthenticate()

  const lockHere = useCallback(() => {
    setError('')
    setLocked(true)
    if (inDesktop()) return
    setPasskey(null)
    endSession().then(setPasskey, (e) => {
      // the session may still be alive: say so rather than look locked
      setPasskey(false)
      setError(`couldn't end the session — ${e instanceof Error ? e.message : String(e)}`)
    })
  }, [])

  const lock = useCallback(() => {
    lockHere()
    channel.current?.postMessage('lock')
  }, [lockHere])

  // tabs share the session cookie: one locking signs them all out, and one
  // unlocking signs them all back in
  useEffect(() => {
    if (inDesktop() || typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(`berglas-ui-lock-${window.location.host}`)
    channel.current = ch
    ch.onmessage = (e) => {
      if (e.data === 'lock') lockHere()
      if (e.data === 'unlock')
        void signedIn().then((ok) => {
          if (!ok) return
          setLocked(false)
          requestRefresh(true)
        })
    }
    return () => {
      ch.close()
      channel.current = null
    }
  }, [lockHere])

  useEffect(() => onCommand('lock', () => lock()), [lock])
  // over everything: nothing opens on top, and Esc doesn't unlock
  useOverlay('lock', 'lock', locked, { close: () => false, escape: () => {} })

  // ⌘L (Ctrl+L) locks. The mac app's Go → Lock has the same key and takes it
  // first; this is for the browser version, where the browser may keep ⌘L for
  // its address bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'l' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
      e.preventDefault()
      lock()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lock])

  useEffect(() => {
    if (locked) document.documentElement.dataset.locked = ''
    else delete document.documentElement.dataset.locked
  }, [locked])

  useEffect(() => {
    if (!minutes || locked) return
    const arm = () => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(lock, minutes * 60_000)
    }
    arm()
    for (const e of ACTIVITY) window.addEventListener(e, arm, { passive: true })
    return () => {
      window.clearTimeout(timer.current)
      for (const e of ACTIVITY) window.removeEventListener(e, arm)
    }
  }, [minutes, locked, lock])

  const unlock = async () => {
    if (busy || passkey === null) return // a prompt is up, or the lock is still ending the session
    if (!secure && !passkey) return setLocked(false)
    setBusy(true)
    setError('')
    try {
      if (passkey) {
        await signInWithPasskey()
        setLocked(false)
        channel.current?.postMessage('unlock')
        // anything that failed while signed out loads again
        requestRefresh(true)
        return
      }
      const r = await desktopAuthenticate('unlock berglas-ui')
      if (r.ok) setLocked(false)
      else setError(r.error || 'not unlocked')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  /** how unlocking checks it's you */
  const mode: 'touchid' | 'passkey' | 'none' = secure ? 'touchid' : passkey === false ? 'none' : 'passkey'
  return { locked, lock, unlock, mode, busy, error, minutes }
}

export type LockState = ReturnType<typeof useLock>
