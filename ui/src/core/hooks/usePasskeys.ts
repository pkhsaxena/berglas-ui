import { useCallback, useEffect, useState } from 'react'
import { type AuthState, type PasskeyInfo, authState, defaultPasskeyName, listPasskeys, registerPasskey, removePasskey, signOut } from '../passkey'
import { errText } from './useApp'

/**
 * The Passkeys block in Settings: the registered passkeys, adding one for
 * this browser, removing one (asked twice: removing is a delete), and
 * signing out. Off (auth.passkeys false) when the core uses launch links.
 */
export function usePasskeys() {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [list, setList] = useState<PasskeyInfo[]>([])
  const [file, setFile] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(defaultPasskeyName)
  /** the passkey waiting for a second click to remove it */
  const [removing, setRemoving] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const a = await authState()
      setAuth(a)
      if (a.passkeys && a.signedIn) {
        const r = await listPasskeys()
        setList(r.passkeys)
        setFile(r.file)
      }
    } catch (e) {
      setError(errText(e))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (step: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await step()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return {
    auth,
    list,
    file,
    error,
    busy,
    name,
    setName,
    removing,
    add: () =>
      run(async () => {
        await registerPasskey(name.trim())
        await load()
      }),
    askRemove: (id: string) => {
      setError('')
      setRemoving(id)
    },
    cancelRemove: () => setRemoving(null),
    confirmRemove: () =>
      run(async () => {
        if (!removing) return
        const r = await removePasskey(removing)
        setRemoving(null)
        setList(r.passkeys)
        // removing the passkey this browser signed in with signs it out
        const a = await authState()
        setAuth(a)
        if (!a.signedIn) window.location.reload()
      }),
    signOut: () =>
      run(async () => {
        await signOut()
        window.location.reload()
      }),
  }
}
