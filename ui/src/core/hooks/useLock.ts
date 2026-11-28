import { useCallback, useEffect, useRef, useState } from 'react'
import { onCommand } from '../commands'
import { desktopAuthenticate, desktopCanAuthenticate, desktopLock, desktopStartsLocked, inDesktop } from '../desktop'
import { useOverlay } from '../overlays'
import { authState, endSession, signedIn, signInWithPasskey } from '../passkey'
import { onSignedOut } from '../api'
import { requestRefresh } from '../refresh'

export type UnlockWith = 'touchid' | 'passkey' | 'none'
/** you: Lock now; idle: lockAfterMinutes; elsewhere: the core ended this browser's session (another browser locked, the sign-in ran out) */
export type LockReason = 'you' | 'idle' | 'elsewhere'

/** How often an open, unlocked page asks whether it is still signed in. */
export const SIGNED_IN_CHECK_MS = 30_000

const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const

/** The last input in any tab of this browser (storage is shared by the origin's tabs). */
const ACTIVITY_KEY = 'berglas-ui:last-activity'
export function noteActivity(now = Date.now()) {
  try {
    localStorage.setItem(ACTIVITY_KEY, String(now))
  } catch {
    // no storage (a private window, blocked site data): each tab counts its own input
  }
}
export function lastActivity(): number {
  try {
    return Number(localStorage.getItem(ACTIVITY_KEY)) || 0
  } catch {
    return 0
  }
}

/**
 * A lock that couldn't end the session on the core, kept for pages loaded
 * after it (a reload, a new tab): they start locked and end the session
 * before asking for the passkey. The value: it was to end every browser's.
 */
const UNENDED_KEY = 'berglas-ui:session-not-ended'
export function noteUnended(everywhere: boolean | null) {
  try {
    if (everywhere === null) localStorage.removeItem(UNENDED_KEY)
    else localStorage.setItem(UNENDED_KEY, everywhere ? '1' : '0')
  } catch {
    // no storage: only the page that locked knows
  }
}
export function unended(): boolean | null {
  try {
    const v = localStorage.getItem(UNENDED_KEY)
    return v === null ? null : v === '1'
  } catch {
    return null
  }
}

/** How often a lock that couldn't end the session tries again. */
const END_RETRY_MS = 10_000

/**
 * Locks the ui: after `minutes` without input (0 = never), or on demand
 * (lock(), the 'lock' command). While locked, <html data-locked> lets the
 * skin hide everything but its lock screen; the page stays as it was
 * underneath, so an open editor keeps its draft. In the mac app unlocking
 * asks for Touch ID or the login password. In a browser signed in with a
 * passkey, Lock now ends every browser's session on the core (nothing can
 * call the api until a passkey unlocks); locking when idle ends only this
 * browser's, so a forgotten tab elsewhere can't sign out the one in use. The
 * other tabs, which share the session, lock and unlock with it, and a page
 * whose session the core ended (another browser locked) shows the lock
 * screen instead of the sign-in, keeping its state. Without passkeys (a -demo,
 * -passkeys=false) the lock only hides the screen. `active`: the app is
 * signed in and loaded, so a 401 means the session ended under it.
 */
export function useLock(minutes: number, active = true) {
  /** a lock from before this page loaded that couldn't end the session */
  const [left] = useState(() => (inDesktop() ? null : unended()))
  const [locked, setLocked] = useState(() => left !== null || desktopStartsLocked())
  const [error, setError] = useState(left !== null ? "The last lock couldn't end the session. Unlocking ends it first, then asks for your passkey." : '')
  const [busy, setBusy] = useState(false)
  const [why, setWhy] = useState<LockReason>('you')
  /** this lock ended the session, so unlocking needs a passkey; null while the core is asked */
  const [passkey, setPasskey] = useState<boolean | null>(left !== null)
  /** the core confirmed the session ended: nothing can read secrets until unlocked */
  const [ended, setEnded] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const channel = useRef<BroadcastChannel | null>(null)
  const secure = desktopCanAuthenticate()
  /** the core signs browsers in with passkeys, so locking ends the session (null until asked) */
  const [passkeysOn, setPasskeysOn] = useState<boolean | null>(null)
  const passkeysOnNow = useRef<boolean | null>(null)
  /** a lock that couldn't end the session: unlocking ends it first (the value: everywhere) */
  const [endFirst, setEndFirst] = useState<boolean | null>(left)

  // asked again once the app is signed in and loaded, if the first ask failed
  // (the core was restarting): until known, a sign-out elsewhere isn't watched
  useEffect(() => {
    if (inDesktop() || passkeysOnNow.current !== null) return
    authState().then(
      (a) => {
        passkeysOnNow.current = a.passkeys
        setPasskeysOn(a.passkeys)
      },
      () => setPasskeysOn(null),
    )
  }, [active])

  const lockHere = useCallback((reason: LockReason, everywhere = false) => {
    setError('')
    setWhy(reason)
    setLocked(true)
    if (inDesktop()) {
      // the core keeps the lock, so a reload doesn't unlock
      if (desktopCanAuthenticate())
        desktopLock().then(
          (ok) => ok || setError("the core didn't lock: reloading the app would unlock it"),
          (e) => setError(`couldn't lock in the core — reloading the app would unlock it (${e instanceof Error ? e.message : String(e)})`),
        )
      return
    }
    setPasskey(null)
    setEnded(false)
    setEndFirst(null)
    endSession(everywhere).then(
      (ok) => {
        setPasskey(ok)
        setEnded(ok)
        noteUnended(null)
      },
      (e) => {
        const why = e instanceof Error ? e.message : String(e)
        // the core said it has no passkeys: the lock can only hide the screen
        if (passkeysOnNow.current === false) {
          setPasskey(false)
          setError(`couldn't end the session — ${why}`)
          return
        }
        // the session may still be alive, so unlocking must not be a plain
        // click (here, or in a page loaded later): it ends the session
        // first, then asks for the passkey. It's also tried again meanwhile.
        setEndFirst(everywhere)
        noteUnended(everywhere)
        setPasskey(true)
        setError(`couldn't end the session — ${why}. It may still be signed in: unlocking ends it first, then asks for your passkey.`)
      },
    )
  }, [])

  /** Lock now ends every browser's session; locking when idle only this one's. */
  const lockAs = useCallback(
    (reason: 'you' | 'idle') => {
      lockHere(reason, reason === 'you')
      channel.current?.postMessage(reason === 'you' ? 'lock' : 'lock-idle')
    },
    [lockHere],
  )
  const lock = useCallback(() => lockAs('you'), [lockAs])

  /** The core already ended this browser's session: show the lock screen, nothing to end. */
  const lockedElsewhere = useCallback(() => {
    setEndFirst(null)
    setEnded(true)
    setError('')
    setWhy('elsewhere')
    setPasskey(true)
    setLocked(true)
  }, [])

  // tabs share the session cookie: one locking signs them all out, and one
  // unlocking signs them all back in
  useEffect(() => {
    if (inDesktop() || typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(`berglas-ui-lock-${window.location.host}`)
    channel.current = ch
    ch.onmessage = (e) => {
      // the tab that locked already ended the session (everywhere or not); this
      // one ends its own again, which is harmless, so its state is known
      if (e.data === 'lock') lockHere('you')
      if (e.data === 'lock-idle') lockHere('idle')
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
    const ms = minutes * 60_000
    let noted = 0
    // the tabs of a browser share one session, so idle means no input in any
    // of them: a tab whose time is up waits for the others' latest input
    const fire = () => {
      const since = Date.now() - lastActivity()
      if (since < ms) timer.current = window.setTimeout(fire, ms - since)
      else lockAs('idle')
    }
    const arm = () => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(fire, ms)
      const now = Date.now()
      if (now - noted > 1000) {
        noted = now
        noteActivity(now)
      }
    }
    arm()
    for (const e of ACTIVITY) window.addEventListener(e, arm, { passive: true })
    return () => {
      window.clearTimeout(timer.current)
      for (const e of ACTIVITY) window.removeEventListener(e, arm)
    }
  }, [minutes, locked, lockAs])

  // another browser's Lock now (or the sign-in running out) ends this
  // browser's session on the core: an api call answers 401, and an open page
  // that makes none checks every SIGNED_IN_CHECK_MS and when you come back
  const watching = active && !locked && passkeysOn === true && !inDesktop()
  useEffect(() => {
    if (!watching) return
    const check = () => {
      if (document.visibilityState !== 'visible') return
      // only a clear "signed out" locks: an unreachable core is not a sign-out
      authState().then((a) => a.signedIn || lockedElsewhere(), () => {})
    }
    const off = onSignedOut(lockedElsewhere)
    const every = window.setInterval(check, SIGNED_IN_CHECK_MS)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      off()
      window.clearInterval(every)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [watching, lockedElsewhere])

  // a lock that couldn't end the session keeps trying, so the session
  // doesn't stay usable while the screen is locked
  useEffect(() => {
    if (!locked || endFirst === null || busy) return
    const every = window.setInterval(() => {
      endSession(endFirst).then(
        (ok) => {
          setEndFirst(null)
          noteUnended(null)
          setError('')
          setEnded(ok)
          if (!ok) setPasskey(false) // the core has no passkeys: nothing to sign in to
        },
        () => {}, // still unreachable: the error shown says so
      )
    }, END_RETRY_MS)
    return () => window.clearInterval(every)
  }, [locked, endFirst, busy])

  const unlock = async () => {
    if (busy || passkey === null) return // a prompt is up, or the lock is still ending the session
    if (!secure && !passkey) return setLocked(false)
    setBusy(true)
    setError('')
    try {
      if (passkey) {
        if (endFirst !== null) {
          // a throw here (the core still unreachable) leaves it locked
          const done = await endSession(endFirst)
          setEndFirst(null)
          noteUnended(null)
          if (!done) {
            // the core has no passkeys after all: nothing to sign in to
            setPasskey(false)
            setLocked(false)
            return
          }
        }
        await signInWithPasskey()
        setLocked(false)
        channel.current?.postMessage('unlock')
        // anything that failed while signed out loads again
        requestRefresh(true)
        return
      }
      const r = await desktopAuthenticate('unlock berglas-ui')
      if (r.ok) {
        setLocked(false)
        // anything the core refused while locked (a reload while locked) loads again
        requestRefresh(true)
      } else setError(r.error || 'not unlocked')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  /** how unlocking checks it's you */
  const mode: UnlockWith = secure ? 'touchid' : passkey === false ? 'none' : 'passkey'
  /** how unlocking will check it's you, known before locking (for hints) */
  const unlockWith: UnlockWith = secure ? 'touchid' : passkeysOn ? 'passkey' : 'none'
  return { locked, lock, unlock, mode, unlockWith, why, busy, error, minutes, ended }
}

export type LockState = ReturnType<typeof useLock>
