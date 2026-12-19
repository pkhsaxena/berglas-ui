import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, lastApiError, type Diagnostics } from './api'
import { diagnosticsText } from './diagnostics'

const facts: Diagnostics = {
  version: 'v1.2.3',
  os: 'darwin',
  arch: 'arm64',
  go: 'go1.27.5',
  demo: false,
  sources: { storage: 2, sm: 1 },
  readOnlySources: 1,
  readOnly: false,
  protectPatterns: 3,
  impersonation: true,
  quotaProject: false,
  credentialsFile: true,
  passkeys: true,
  lockAfterMinutes: 0,
  watched: 4,
}
const ui = { app: 'browser version', browser: 'TestBrowser/1.0', skin: 'native', theme: 'System', lastError: null }

describe('diagnosticsText', () => {
  it('lays out the facts', () => {
    const t = diagnosticsText(facts, ui)
    expect(t).toContain('version: v1.2.3 (browser version)\n')
    expect(t).toContain('system: darwin/arm64, go1.27.5\n')
    expect(t).toContain('browser: TestBrowser/1.0\n')
    expect(t).toContain('skin: native, theme: System\n')
    expect(t).toContain('sources: 2 Cloud Storage, 1 Secret Manager; read-only: 1\n')
    expect(t).toContain('lock after: never')
    expect(t).toContain('impersonation: yes; quota project: no; GOOGLE_APPLICATION_CREDENTIALS set: yes')
    expect(t).toContain('passkeys: on; watched secrets: 4\n')
    expect(t).toContain('last error: none since this page loaded\n')
  })

  it('leaves the browser line out in the mac app, and marks demo', () => {
    const t = diagnosticsText({ ...facts, demo: true, sources: {} }, { ...ui, app: 'mac app', browser: '' })
    expect(t).not.toContain('browser:')
    expect(t).toContain('(mac app, demo)')
    expect(t).toContain('sources: none;')
  })
})

describe('lastApiError', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the kind and endpoint of a failure, not its message or the names in the query', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'permission_denied', message: 'no access to bucket leak-bucket' } }), { status: 403 })),
    )
    await expect(api.list('storage', 'leak-bucket')).rejects.toThrow('leak-bucket')
    const e = lastApiError()
    expect(e).toMatchObject({ status: 403, code: 'permission_denied', path: '/api/secrets' })
    const t = diagnosticsText(facts, { ...ui, lastError: e })
    expect(t).toMatch(/last error: permission_denied \(403\) from \/api\/secrets, \d+s ago\n/)
    expect(t).not.toContain('leak')
  })

  it('records a core that does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Load failed'))))
    await expect(api.status()).rejects.toThrow()
    expect(lastApiError()).toMatchObject({ status: 0, code: 'offline', path: '/api/status' })
    expect(diagnosticsText(facts, { ...ui, lastError: lastApiError() })).toContain('offline (no answer) from /api/status')
  })
})
