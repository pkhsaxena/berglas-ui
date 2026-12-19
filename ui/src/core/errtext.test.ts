import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from './api'
import { errText } from './hooks/useApp'

describe('errText', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("puts the core hint first, then Google's message", () => {
    expect(errText(new ApiError(403, 'permission_denied', 'Permission denied', 'You need X.'))).toBe('You need X. Google said: Permission denied')
  })

  it('shows the message alone without a hint, and anything else as text', () => {
    expect(errText(new ApiError(404, 'not_found', 'no such secret'))).toBe('no such secret')
    expect(errText(new Error('boom'))).toBe('boom')
    expect(errText('plain')).toBe('plain')
  })

  it("reads the hint from the core's error response", async () => {
    const body = { error: { code: 'permission_denied', message: 'Permission denied', hint: 'You need Cloud KMS CryptoKey Decrypter.' } }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 403 })))
    const e = await api.list('storage', 'b').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ApiError)
    expect((e as ApiError).hint).toBe('You need Cloud KMS CryptoKey Decrypter.')
    expect(errText(e)).toBe('You need Cloud KMS CryptoKey Decrypter. Google said: Permission denied')
  })
})
