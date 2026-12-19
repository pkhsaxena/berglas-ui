import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeText } from './api'
import { duplicateDraft, duplicateTargets } from './duplicate'
import { DEFAULT_SETTINGS } from './settings'
import type { Source } from './sources'

afterEach(() => vi.unstubAllGlobals())

/** Answers /api/secrets/read with this plaintext and records what was asked. */
function serve(plaintext: string, secret: Record<string, unknown> = { backend: 'sm', parent: 'p', name: 'api-dev', version: '7' }) {
  const asked: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init: RequestInit) => {
      asked.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ secret: { ...secret, plaintext } }), { status: 200 })
    }),
  )
  return asked
}

describe('duplicateDraft', () => {
  it("starts from the latest value under <name>-copy, whatever version is shown", async () => {
    const asked = serve(encodeText('A=1\nB=2\n'))
    const d = await duplicateDraft({ backend: 'sm', parent: 'p', name: 'api-dev', version: '3' })
    expect(d).toEqual({ name: 'api-dev-copy', text: 'A=1\nB=2\n', from: 'sm://p/api-dev', duplicate: true })
    expect(asked).toEqual([{ backend: 'sm', parent: 'p', name: 'api-dev' }])
  })

  it("offers a storage original's KMS key for its own bucket", async () => {
    const key = 'projects/x/locations/global/keyRings/r/cryptoKeys/k'
    serve(encodeText('v'), { backend: 'storage', parent: 'b', name: 'tls', generation: '9', kmsKey: key })
    const d = await duplicateDraft({ backend: 'storage', parent: 'b', name: 'tls' })
    expect(d.kms).toEqual({ source: 'storage:b', key })
  })

  it("refuses a value that isn't text", async () => {
    serve(btoa(String.fromCharCode(0xff, 0xfe, 0x00)))
    await expect(duplicateDraft({ backend: 'sm', parent: 'p', name: 'blob' })).rejects.toThrow("blob isn't text (3 bytes)")
  })
})

describe('duplicateTargets', () => {
  const dev: Source = { backend: 'storage', parent: 'dev-bucket' }
  const prod: Source = { backend: 'storage', parent: 'prod-bucket', readOnly: true }
  const sm: Source = { backend: 'sm', parent: 'proj' }

  it('leaves out read-only sources', () => {
    expect(duplicateTargets([dev, prod, sm], { ...DEFAULT_SETTINGS, sources: [dev, prod, sm] })).toEqual([dev, sm])
  })

  it('offers none when everything is read-only', () => {
    expect(duplicateTargets([dev, sm], { ...DEFAULT_SETTINGS, readOnly: true, sources: [dev, sm] })).toEqual([])
  })
})
