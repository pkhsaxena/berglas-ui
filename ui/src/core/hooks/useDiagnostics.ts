import { useEffect, useState } from 'react'
import { api, lastApiError, type Diagnostics } from '../api'
import { copyText } from '../clipboard'
import { inDesktop } from '../desktop'
import { diagnosticsText } from '../diagnostics'
import { errText } from './useApp'

/**
 * Settings → About → Diagnostics. The core's facts are fetched when the row
 * shows, so the click copies at once: Safari refuses a clipboard write that
 * comes after a network wait. The last error is read at the click.
 */
export function useDiagnostics(skin: string, theme: string) {
  const [facts, setFacts] = useState<Diagnostics | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api
      .diagnostics()
      .then((d) => live && setFacts(d))
      .catch((e: unknown) => live && setError(`Couldn't read the diagnostics — ${errText(e)}`))
    return () => {
      live = false
    }
  }, [])

  const copy = () => {
    if (!facts) return
    const desktop = inDesktop()
    const text = diagnosticsText(facts, { app: desktop ? 'mac app' : 'browser version', browser: desktop ? '' : navigator.userAgent, skin, theme, lastError: lastApiError() })
    setNote('')
    setError('')
    copyText(text).then(
      () => setNote('Copied. Paste it in the issue.'),
      (e: unknown) => setError(`Couldn't copy — ${errText(e)}`),
    )
  }

  return { ready: facts !== null, copy, note, error }
}
