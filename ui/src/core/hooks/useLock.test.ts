import { afterEach, describe, expect, it, vi } from 'vitest'
import { lastActivity, noteActivity } from './useLock'

describe('idle activity shared by tabs', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads back the last input any tab noted', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    expect(lastActivity()).toBe(0)
    noteActivity(1234)
    expect(lastActivity()).toBe(1234)
  })

  it('falls back to 0 when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    expect(() => noteActivity(5)).not.toThrow()
    expect(lastActivity()).toBe(0)
  })
})
