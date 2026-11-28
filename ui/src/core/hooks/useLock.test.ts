import { afterEach, describe, expect, it, vi } from 'vitest'
import { lastActivity, noteActivity, noteUnended, unended } from './useLock'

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

describe('a lock that could not end the session', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is remembered for pages loaded later, until cleared', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    })
    expect(unended()).toBe(null)
    noteUnended(true)
    expect(unended()).toBe(true)
    noteUnended(false)
    expect(unended()).toBe(false)
    noteUnended(null)
    expect(unended()).toBe(null)
  })

  it('is not remembered when storage is blocked', () => {
    const no = () => {
      throw new Error('blocked')
    }
    vi.stubGlobal('localStorage', { getItem: no, setItem: no, removeItem: no })
    expect(() => noteUnended(true)).not.toThrow()
    expect(unended()).toBe(null)
  })
})
