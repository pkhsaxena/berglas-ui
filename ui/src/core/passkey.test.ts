import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, onSignedOut } from './api'
import { defaultPasskeyName, endSession } from './passkey'

describe('defaultPasskeyName', () => {
  it('names the browser and the system', () => {
    expect(defaultPasskeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15')).toBe('Safari on Mac')
    expect(defaultPasskeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36')).toBe('Chrome on Mac')
    expect(defaultPasskeyName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0')).toBe('Edge on Windows')
    expect(defaultPasskeyName('Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0')).toBe('Firefox on Linux')
    expect(defaultPasskeyName('something else')).toBe('Browser')
  })
})

describe('endSession', () => {
  afterEach(() => vi.unstubAllGlobals())
  const respond = (status: number) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status === 200 ? { ok: true } : { error: { code: 'x', message: 'nope' } }), { status })))

  it('says a passkey is needed once the core ended the session', async () => {
    respond(200)
    await expect(endSession()).resolves.toBe(true)
    expect(fetch).toHaveBeenCalledWith('/api/auth/signout', expect.objectContaining({ method: 'POST' }))
  })
  it('asks the core to end every session only for Lock now', async () => {
    respond(200)
    await endSession()
    expect(fetch).toHaveBeenLastCalledWith('/api/auth/signout', expect.objectContaining({ body: '{}' }))
    await endSession(true)
    expect(fetch).toHaveBeenLastCalledWith('/api/auth/signout', expect.objectContaining({ body: '{"everywhere":true}' }))
  })
  it('says the lock only hides the screen when the core has no passkeys', async () => {
    respond(404)
    await expect(endSession()).resolves.toBe(false)
  })
  it('fails loudly when the session may still be alive', async () => {
    respond(500)
    await expect(endSession()).rejects.toThrow('nope')
  })
})

describe('onSignedOut', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('fires when an api call answers 401, so the page locks instead of losing its state', async () => {
    vi.stubGlobal('window', new EventTarget())
    const seen = vi.fn()
    const off = onSignedOut(seen)
    for (const status of [500, 401]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'x', message: 'no' } }), { status })))
      await api.status().catch(() => {})
    }
    expect(seen).toHaveBeenCalledTimes(1)
    off()
    await api.status().catch(() => {})
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
