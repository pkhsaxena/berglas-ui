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
      <div style={{ marginTop: 12 }}>
        <div className="t-error">error: this browser is not paired with the running core.</div>
        <div className="muted"># open the link printed in the terminal that started berglas-ui. it carries a one-session token.</div>
      </div>
    )
  if (!passkeysSupported() || window.location.hostname !== auth.host)
    return (
      <div style={{ marginTop: 12 }}>
        <div className="t-error">error: passkeys don't work at this address.</div>
        <div className="muted">
          # open berglas-ui at <span className="t-string">http://{auth.host}:{window.location.port}</span>
        </div>
      </div>
    )
  const err = error && <div className="t-error">error: {error}</div>
  if (auth.setup)
    return (
      <form
        style={{ marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault()
          register(name)
        }}
      >
        <div className="term-ln">
          <span className="t-prompt">$</span> <span className="t-function">passkey</span> <span className="t-string">register</span>
        </div>
        <div className="muted"># from now on you sign in with it: touch id, windows hello, or your phone.</div>
        <div className="muted"># your browser or password manager keeps the passkey; the core only keeps its public half.</div>
        <label className="row">
          <span className="muted">name</span>
          <input type="text" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} aria-label="passkey name" />
        </label>
        <div className="row">
          <button className="primary" type="submit" disabled={busy || !name.trim()}>
            {busy ? 'waiting for the passkey…' : 'create passkey'}
          </button>
        </div>
        {err}
      </form>
    )
  if (auth.registered === 0)
    return (
      <div style={{ marginTop: 12 }}>
        <div className="t-error">error: no passkey is registered yet.</div>
        <div className="muted"># open the setup link berglas-ui printed when it started. in docker:</div>
        <div className="term-ln">
          <span className="t-prompt">$</span> <span className="t-function">docker</span> <span className="t-string">logs berglas-ui</span>
        </div>
        <div className="muted"># or, with compose:</div>
        <div className="term-ln">
          <span className="t-prompt">$</span> <span className="t-function">docker</span> <span className="t-string">compose -f docker/compose.yaml logs berglas-ui</span>
        </div>
      </div>
    )
  return (
    <div style={{ marginTop: 12 }}>
      <div className="term-ln">
        <span className="t-prompt">$</span> <span className="t-function">passkey</span> <span className="t-string">sign-in</span>
      </div>
      <div className="muted"># use the passkey you registered: touch id, windows hello, or your phone.</div>
      <div className="row">
        <button className="primary" onClick={withPasskey} disabled={busy} autoFocus>
          {busy ? 'waiting for the passkey…' : 'sign in with passkey'}
        </button>
      </div>
      {err}
    </div>
  )
}
