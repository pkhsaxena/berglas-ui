// Typed client for the core's JSON api. The ui only talks to this interface,
// so a desktop shell can swap the transport without touching screens.
import type { TimeZone } from './time'

export type Backend = 'storage' | 'sm'

export type EnvOrder = 'sorted' | 'file'

export type Secret = {
  backend: Backend
  parent: string
  name: string
  version?: string
  generation?: string
  metageneration?: string
  kmsKey?: string
  locations?: string[]
  updatedAt: string
  /** base64; only present on read */
  plaintext?: string
}

export type Ref = { backend: Backend; parent: string; name: string; version?: string }

/** A watched secret with a version this core didn't write. */
export type WatchChange = { backend: Backend; parent: string; name: string; version?: string; deleted?: boolean; at: string }

/** A secret by source and name (no version): favourites, recents, watched. */
export type SecretRef = { backend: Backend; parent: string; name: string }

export type Status = {
  version: string
  credentials: boolean
  account?: string
  project?: string
  error?: string
  hint?: string
  /** in-memory demo store; nothing reaches google cloud */
  demo?: boolean
  /** service account the core acts as, from credentials.impersonateServiceAccount */
  impersonating?: string
  quotaProject?: string
}

export class ApiError extends Error {
  status: number
  code: string
  /** what to do about it, e.g. for a refused permission the role to ask for */
  hint: string
  constructor(status: number, code: string, message: string, hint = '') {
    super(message)
    this.status = status
    this.code = code
    this.hint = hint
  }
}

/** Header carrying the typed secret name for writes to a protected name. */
const CONFIRM_HEADER = 'X-Berglas-Confirm'

/** The last failed api call, for "Copy diagnostics": its kind and endpoint, never its message (Google's text can name buckets). */
export type LastApiError = { status: number; code: string; path: string; at: number }
let lastError: LastApiError | null = null
export const lastApiError = () => lastError

/** Notes a failure for lastApiError and returns it to throw. The query (secret names) is dropped. */
function failed(path: string, e: ApiError): ApiError {
  lastError = { status: e.status, code: e.code, path: path.split('?')[0], at: Date.now() }
  return e
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, confirm?: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  // headers carry bytes, not UTF-8: a name like café-prod would never match
  // (and an emoji makes fetch throw), so it goes percent-encoded
  if (confirm) headers[CONFIRM_HEADER] = encodeURIComponent(confirm)
  let res: Response
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw failed(path, new ApiError(0, 'offline', 'cannot reach the core — is berglas-ui still running?'))
  }
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    throw failed(path, new ApiError(res.status, 'bad_response', `unexpected response (${res.status})`))
  }
  // also on a refusal: the core logs refused writes too
  const auditError = (data as { auditError?: string }).auditError
  if (auditError && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AUDIT_ERROR_EVENT, { detail: auditError }))
  // a write that happened with a problem after it (a storage update's readers not copied)
  const warning = (data as { warning?: string }).warning
  if (res.ok && warning && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AUDIT_ERROR_EVENT, { detail: warning }))
  if (!res.ok) {
    // the core ended this browser's session (another browser locked, the sign-in ran out)
    if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
    const e = (data as { error?: { code: string; message: string; hint?: string } }).error
    throw failed(path, new ApiError(res.status, e?.code ?? 'error', e?.message ?? `request failed (${res.status})`, e?.hint))
  }
  return data as T
}

const AUDIT_ERROR_EVENT = 'berglas-ui:audit-error'
const SIGNED_OUT_EVENT = 'berglas-ui:signed-out'

/** Runs `fn` when an api call answers 401; returns a function that stops it. */
export function onSignedOut(fn: () => void): () => void {
  window.addEventListener(SIGNED_OUT_EVENT, fn)
  return () => window.removeEventListener(SIGNED_OUT_EVENT, fn)
}

/**
 * Calls cb when a write succeeded but something about it went wrong: the core
 * could not add it to the audit log, or a step after the write failed.
 * Returns an unsubscribe function.
 */
export function onAuditError(cb: (message: string) => void): () => void {
  const h = (e: Event) => cb((e as CustomEvent<string>).detail)
  window.addEventListener(AUDIT_ERROR_EVENT, h)
  return () => window.removeEventListener(AUDIT_ERROR_EVENT, h)
}

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString()

/** What the core says for "Copy diagnostics": fixed words, counts and yes/no only. */
export type Diagnostics = {
  version: string
  os: string
  arch: string
  go: string
  demo: boolean
  /** by backend: "storage", "sm", or "other" */
  sources: Record<string, number>
  readOnlySources: number
  readOnly: boolean
  protectPatterns: number
  impersonation: boolean
  quotaProject: boolean
  credentialsFile: boolean
  passkeys: boolean
  lockAfterMinutes: number
  watched: number
}

/** A source as stored in the config file; see core/internal/config. */
export type SourceConfig = {
  backend: Backend
  parent: string
  label?: string
  kmsKey?: string
  readOnly?: boolean
  protect?: string[]
  group?: string
  default?: boolean
}

/** An "act as" choice from credentials.choices: a service account to impersonate (none = your own ADC identity). */
export type Identity = { label?: string; impersonateServiceAccount?: string; quotaProject?: string }

/** The resolved config the core returns (defaults applied). */
export type Config = {
  /** the ui skin to load; the ui falls back to its default for unknown names */
  skin?: string
  theme?: string
  timeZone: TimeZone
  /** .env views: sorted by section and key, or in file order */
  envOrder: EnvOrder
  readOnly: boolean
  protect: string[]
  revealSeconds: number
  /** lock the ui after this many minutes without input; 0 = never */
  lockAfterMinutes: number
  clipboardClearSeconds: number
  /** how long cached secret and version lists are kept; 0 = no cache */
  cacheSeconds: number
  /** at most this many cached lists */
  cacheEntries: number
  /** ui zoom in percent */
  zoom: number
  auditLog: string
  credentials: { impersonateServiceAccount?: string; quotaProject?: string; choices?: Identity[] }
  sources: SourceConfig[]
  /** starred secrets; recently opened (newest first); watched for new versions */
  favorites: SecretRef[]
  recent: SecretRef[]
  /** the recent list folded to its heading */
  recentCollapsed: boolean
  /** the side bar (sources and the secret list) hidden */
  sidebarCollapsed: boolean
  watch: SecretRef[]
  /** how often the mac app checks watched secrets */
  watchMinutes: number
  /** screenshots and screen sharing may see the mac app's window; read when the app starts */
  allowScreenCapture: boolean
  /** mac app: let copies reach other Apple devices through Universal Clipboard */
  allowUniversalClipboard: boolean
  /** the browser version's address and whether it opens a browser; both read when it starts */
  listen: string
  openBrowser: boolean
  /** set when the config is a temporary demo file (deleted on exit) */
  throwaway?: boolean
  /** where the core keeps the file, for display */
  path: string
}

/** What POST /api/config can change: any of these, saved together in one write of the file. */
export type ConfigPatch = Partial<
  Pick<
    Config,
    | 'skin'
    | 'zoom'
    | 'theme'
    | 'timeZone'
    | 'envOrder'
    | 'sources'
    | 'favorites'
    | 'recent'
    | 'recentCollapsed'
    | 'sidebarCollapsed'
    | 'watch'
    | 'readOnly'
    | 'protect'
    | 'lockAfterMinutes'
    | 'revealSeconds'
    | 'clipboardClearSeconds'
    | 'allowScreenCapture'
    | 'allowUniversalClipboard'
    | 'cacheSeconds'
    | 'cacheEntries'
    | 'watchMinutes'
    | 'auditLog'
    | 'listen'
    | 'openBrowser'
  >
>

export const api = {
  status: () => call<Status>('GET', '/api/status'),
  /** Counts and yes/no facts for a bug report; never names (see core diagnostics.go). */
  diagnostics: () => call<Diagnostics>('GET', '/api/diagnostics'),
  config: () => call<Config>('GET', '/api/config'),
  setConfig: (c: ConfigPatch) => call<Config>('POST', '/api/config', c),
  /** Switches the identity the core acts as and saves it; returns the config. */
  setIdentity: (impersonateServiceAccount: string, quotaProject: string) =>
    call<Config>('POST', '/api/credentials', { impersonateServiceAccount, quotaProject }),
  /** Watched secrets that changed and haven't been opened since. */
  watchChanges: () => call<{ changes: WatchChange[]; checkedAt: string }>('GET', '/api/watch'),
  watchAck: (r: SecretRef) => call<{ ok: boolean }>('POST', '/api/watch/ack', r),
  watchCheck: () => call<{ found: WatchChange[] }>('POST', '/api/watch/check', {}),
  list: (backend: Backend, parent: string, prefix = '') =>
    call<{ secrets: Secret[] }>('GET', `/api/secrets?${qs({ backend, parent, prefix })}`).then((r) => r.secrets),
  versions: (r: Ref) =>
    call<{ versions: Secret[] }>('GET', `/api/secrets/versions?${qs({ backend: r.backend, parent: r.parent, name: r.name })}`).then(
      (x) => x.versions,
    ),
  /** Per-key fingerprints of several .env secrets (latest versions); never values. See ./drift. */
  drift: (backend: Backend, parent: string, names: string[]) =>
    call<{ secrets: DriftSecret[] }>('POST', '/api/secrets/drift', { backend, parent, names }).then((x) => x.secrets),
  read: (r: Ref) => call<{ secret: Secret }>('POST', '/api/secrets/read', r).then((x) => x.secret),
  /** `confirm` is the typed secret name, needed when the name is protected. */
  update: (u: UpdateInput, confirm?: string) => call<{ secret: Secret }>('POST', '/api/secrets/update', u, confirm).then((x) => x.secret),
  /** kmsKey may be left out for storage when the source has one in the config. */
  create: (c: CreateInput, confirm?: string) => call<{ secret: Secret }>('POST', '/api/secrets/create', c, confirm).then((x) => x.secret),
  remove: (r: Omit<Ref, 'version'>, confirm?: string) => call<{ ok: boolean }>('POST', '/api/secrets/delete', r, confirm),
}

/**
 * One secret as the drift route sees it. fp fingerprints a value without
 * surrounding quotes, exact as written; both are HMACs under a key that only
 * the running core has, so equal values match but nothing can be read back.
 */
export type DriftSecret = {
  name: string
  version?: string
  /** false when the value isn't a .env file; `value` then fingerprints all of it */
  env: boolean
  keys?: { key: string; fp: string; exact: string; empty?: boolean }[]
  value?: string
  error?: string
}

export type CreateInput = {
  backend: Backend
  parent: string
  name: string
  /** base64 */
  plaintext: string
  kmsKey?: string
}

/**
 * Writes a new version. The expected* fields carry what was loaded; the core
 * rejects the write with 409 "modified" if the secret moved on since.
 */
export type UpdateInput = {
  backend: Backend
  parent: string
  name: string
  /** base64 */
  plaintext: string
  expectedGeneration?: string
  expectedMetageneration?: string
  expectedVersion?: string
}

export function encodeText(text: string): string {
  let bin = ''
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** The id of a version: generation for storage, version for secret manager. */
export const versionOf = (s: Secret) => (s.backend === 'storage' ? s.generation : s.version) ?? ''

export function refString(r: Ref): string {
  const base = `${r.backend === 'storage' ? 'berglas' : 'sm'}://${r.parent}/${r.name}`
  return r.version ? `${base}#${r.version}` : base
}

export function decodeValue(b64: string | undefined): { bytes: Uint8Array; text: string | null } {
  const bin = atob(b64 ?? '')
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  try {
    return { bytes, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  } catch {
    return { bytes, text: null }
  }
}
