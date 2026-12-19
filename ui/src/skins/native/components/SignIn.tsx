import { useState } from 'react'
import type { AuthState } from '../../../core/passkey'
import { defaultPasskeyName, passkeysSupported } from '../../../core/passkey'

type Props = {
  auth?: AuthState
  busy: boolean
  error: string
  withPasskey: () => void
  register: (name: string) => void
}

/** Shown until this browser is signed in: a passkey, the setup link, or the launch link. */
export function SignIn({ auth, busy, error, withPasskey, register }: Props) {
  const [name, setName] = useState(defaultPasskeyName)
  if (!auth?.passkeys)
    return (
      <div className="notice">
        <div className="bad-text strong">This browser isn't paired with the running core.</div>
        <div className="muted">Open the link printed in the terminal that started berglas-ui. It carries a one-session token.</div>
      </div>
    )
  if (!passkeysSupported() || window.location.hostname !== auth.host)
    return (
      <div className="notice">
        <div className="bad-text strong">Passkeys don't work at this address.</div>
        <div className="muted">
          Open berglas-ui at <span className="mono">http://{auth.host}:{window.location.port}</span>.
        </div>
      </div>
    )
  const err = error && <div className="bad-text">{error}</div>
  if (auth.setup)
    return (
      <form
        className="notice"
        onSubmit={(e) => {
          e.preventDefault()
          register(name)
        }}
      >
        <div className="strong">Register a passkey</div>
        <div className="muted">
          From now on you sign in to berglas-ui with it: Touch ID, Windows Hello, or your phone. Your browser or password manager keeps the passkey; the core only keeps its public half.
        </div>
        <label className="row">
          <span className="muted">Name</span>
          <input type="text" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} aria-label="passkey name" />
        </label>
        <div>
          <button className="btn primary" type="submit" disabled={busy || !name.trim()}>
            {busy ? 'Waiting for the passkey…' : 'Create passkey'}
          </button>
        </div>
        {err}
      </form>
    )
  if (auth.registered === 0)
    return (
      <div className="notice">
        <div className="bad-text strong">No passkey is registered yet.</div>
        <div className="muted">
          Open the setup link berglas-ui printed when it started. In Docker: <span className="mono">docker logs berglas-ui</span>, or with Compose: <span className="mono">docker compose -f docker/compose.yaml logs berglas-ui</span>
        </div>
      </div>
    )
  return (
    <div className="notice">
      <div className="strong">Sign in to berglas-ui</div>
      <div className="muted">Use the passkey you registered: Touch ID, Windows Hello, or your phone.</div>
      <div>
        <button className="btn primary" onClick={withPasskey} disabled={busy} autoFocus>
          {busy ? 'Waiting for the passkey…' : 'Sign in with passkey'}
        </button>
      </div>
      {err}
    </div>
  )
}
