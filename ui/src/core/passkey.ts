// Passkey sign-in for the browser version (see core/internal/server/passkeys.go).
// The core sends WebAuthn options as JSON with base64url for binary fields;
// this turns them into what navigator.credentials wants and the answers back
// into JSON. Done by hand: not every browser has parseCreationOptionsFromJSON.
import { ApiError } from './api'

export type AuthState = {
  /** passkey sign-in is on; false: the per-launch link signs in */
  passkeys: boolean
  registered: number
  signedIn: boolean
  /** opened from the setup link: may register the first passkey */
  setup: boolean
  /** the site name passkeys belong to */
  host?: string
  /** where the public keys are kept (only when signed in) */
  file?: string
}

export type PasskeyInfo = { id: string; name: string; created: string; lastUsed?: string; synced: boolean }

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline', 'cannot reach the core — is berglas-ui still running?')
  }
  const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string }; auditError?: string }
  // a passkey added or removed that couldn't go into the audit log: shown like a write's
  if (data.auditError && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('berglas-ui:audit-error', { detail: data.auditError }))
  if (!res.ok) throw new ApiError(res.status, data.error?.code ?? 'error', data.error?.message ?? `request failed (${res.status})`)
  return data as T
}

export const authState = () => call<AuthState>('GET', '/api/auth/state')
export const listPasskeys = () => call<{ passkeys: PasskeyInfo[]; file: string }>('GET', '/api/passkeys')
export const removePasskey = (id: string) => call<{ passkeys: PasskeyInfo[]; file: string }>('POST', '/api/passkeys/delete', { id })
/** Ends this browser's session; `everywhere` ends every browser's (Lock now). */
export const signOut = (everywhere = false) => call<{ ok: boolean }>('POST', '/api/auth/signout', everywhere ? { everywhere: true } : {})

/** Whether this browser has a signed-in session now. */
export const signedIn = () => authState().then((a) => a.signedIn, () => false)

/**
 * Ends this browser's session for the lock, or with `everywhere` every
 * browser's. True: passkeys are on and the session is gone, so unlocking
 * needs a passkey. False: the core has no passkeys (the per-launch token), so
 * a lock can only hide the screen.
 */
export async function endSession(everywhere = false): Promise<boolean> {
  try {
    await signOut(everywhere)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return false
    throw e
  }
}

const fromB64 = (s: string): ArrayBuffer => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out.buffer
}

const toB64 = (buf: ArrayBuffer | null): string | undefined => {
  if (!buf) return undefined
  let s = ''
  for (const c of new Uint8Array(buf)) s += String.fromCharCode(c)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

type Desc = { type: 'public-key'; id: string; transports?: AuthenticatorTransport[] }
const descs = (l?: Desc[]) => l?.map((d) => ({ ...d, id: fromB64(d.id) }))

/** Why a passkey prompt failed, in words a person can act on. */
function promptError(e: unknown): Error {
  if (e instanceof ApiError) return e
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError') return new Error('The passkey prompt was cancelled or timed out.')
    if (e.name === 'InvalidStateError') return new Error('This device already has a passkey for berglas-ui.')
    if (e.name === 'SecurityError') return new Error(`This address can't use passkeys. Open berglas-ui at http://berglas-ui.localhost.`)
    return new Error(`${e.name}: ${e.message}`)
  }
  return e instanceof Error ? e : new Error(String(e))
}

/** True when this browser can make and use passkeys here. */
export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext

/** Makes a passkey on this device and registers it with the core. */
export async function registerPasskey(name: string): Promise<void> {
  try {
    const { id, options: o } = await call<{ id: string; options: any }>('POST', '/api/auth/register/begin', { name })
    const cred = (await navigator.credentials.create({
      publicKey: {
        ...o,
        challenge: fromB64(o.challenge),
        user: { ...o.user, id: fromB64(o.user.id) },
        excludeCredentials: descs(o.excludeCredentials),
      },
    })) as PublicKeyCredential | null
    if (!cred) throw new Error('No passkey was made.')
    const r = cred.response as AuthenticatorAttestationResponse
    await call('POST', `/api/auth/register/finish?id=${encodeURIComponent(id)}`, {
      id: cred.id,
      rawId: toB64(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: {
        clientDataJSON: toB64(r.clientDataJSON),
        attestationObject: toB64(r.attestationObject),
        transports: r.getTransports?.() ?? [],
      },
    })
  } catch (e) {
    throw promptError(e)
  }
}

/** Asks for any registered passkey and signs this browser in with it. */
export async function signInWithPasskey(): Promise<void> {
  try {
    const { id, options: o } = await call<{ id: string; options: any }>('POST', '/api/auth/login/begin')
    const cred = (await navigator.credentials.get({
      publicKey: { ...o, challenge: fromB64(o.challenge), allowCredentials: descs(o.allowCredentials) },
    })) as PublicKeyCredential | null
    if (!cred) throw new Error('No passkey was chosen.')
    const r = cred.response as AuthenticatorAssertionResponse
    await call('POST', `/api/auth/login/finish?id=${encodeURIComponent(id)}`, {
      id: cred.id,
      rawId: toB64(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: {
        clientDataJSON: toB64(r.clientDataJSON),
        authenticatorData: toB64(r.authenticatorData),
        signature: toB64(r.signature),
        userHandle: toB64(r.userHandle),
      },
    })
  } catch (e) {
    throw promptError(e)
  }
}

/** A name for this browser's passkey, like "Safari on Mac". */
export function defaultPasskeyName(ua = navigator.userAgent): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}
