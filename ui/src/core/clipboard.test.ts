import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { copySecret } from './clipboard'

let board = ''
let readable = true

beforeEach(() => {
  vi.useFakeTimers()
  board = ''
  readable = true
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (t: string) => void (board = t),
      readText: async () => {
        if (!readable) throw new Error('denied')
        return board
      },
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('clears the copied value after the delay', async () => {
  const notes: string[] = []
  await copySecret('s3cret', 30, (m) => notes.push(m))
  expect(board).toBe('s3cret')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(board).toBe('')
  expect(notes).toEqual(['clipboard cleared'])
})

test('leaves the clipboard alone when the user copied something else', async () => {
  const notes: string[] = []
  await copySecret('s3cret', 30, (m) => notes.push(m))
  board = 'something the user copied later'
  await vi.advanceTimersByTimeAsync(30_000)
  expect(board).toBe('something the user copied later')
  expect(notes).toEqual([])
})

test('says so when it cannot read the clipboard, and does not clear', async () => {
  const notes: string[] = []
  readable = false
  await copySecret('s3cret', 30, (m) => notes.push(m))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(board).toBe('s3cret')
  expect(notes[0]).toMatch(/still there/)
})

test('0 never clears; a newer copy replaces the pending clear', async () => {
  await copySecret('a', 0, () => {})
  await vi.advanceTimersByTimeAsync(600_000)
  expect(board).toBe('a')
  await copySecret('b', 30, () => {})
  await vi.advanceTimersByTimeAsync(10_000)
  await copySecret('c', 30, () => {})
  await vi.advanceTimersByTimeAsync(25_000) // first timer would have fired here
  expect(board).toBe('c')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(board).toBe('')
})

test('uses a swapped-in backend, e.g. the desktop app', async () => {
  const calls: string[] = []
  const { setClipboardBackend } = await import('./clipboard')
  setClipboardBackend({
    write: async (t) => void calls.push(`write ${t}`),
    clearIf: async (t) => (calls.push(`clearIf ${t}`), true),
  })
  try {
    const notes: string[] = []
    await copySecret('s3cret', 30, (m) => notes.push(m))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(calls).toEqual(['write s3cret', 'clearIf s3cret'])
    expect(board).toBe('') // the browser clipboard was never touched
    expect(notes).toEqual(['clipboard cleared'])
  } finally {
    setClipboardBackend(null)
  }
})

// a ⌘C the app takes over (rows of a .env table): a stand-in for the copy event
const copyEvent = (withData = true) => {
  const data: Record<string, string> = {}
  const e = { defaultPrevented: false, preventDefault: () => void (e.defaultPrevented = true), clipboardData: withData ? { setData: (t: string, v: string) => void (data[t] = v) } : null }
  return { e: e as unknown as ClipboardEvent, data, prevented: () => e.defaultPrevented }
}

test('a taken-over ⌘C fills the event in the browser, and is cleared later', async () => {
  const { copyOnEvent } = await import('./clipboard')
  const { e, data, prevented } = copyEvent()
  board = 'A=1\nB=2\n' // what the browser puts on the clipboard from the event's data
  copyOnEvent(e, 'A=1\nB=2\n', 30, () => {})
  expect(prevented()).toBe(true)
  expect(data['text/plain']).toBe('A=1\nB=2\n')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(board).toBe('')
})

test('a taken-over ⌘C goes through a swapped-in backend, not the event (the desktop app conceals it)', async () => {
  const calls: string[] = []
  const { copyOnEvent, setClipboardBackend } = await import('./clipboard')
  setClipboardBackend({
    write: async (t) => void calls.push(`write ${t}`),
    clearIf: async (t) => (calls.push(`clearIf ${t}`), true),
  })
  try {
    const { e, data, prevented } = copyEvent()
    copyOnEvent(e, 'A=1\n', 30, () => {})
    expect(prevented()).toBe(true)
    expect(data).toEqual({}) // nothing reaches the system clipboard through WebKit
    await vi.advanceTimersByTimeAsync(30_000)
    expect(calls).toEqual(['write A=1\n', 'clearIf A=1\n'])
  } finally {
    setClipboardBackend(null)
  }
})

test('a taken-over ⌘C that the backend refuses says so', async () => {
  const { copyOnEvent, setClipboardBackend } = await import('./clipboard')
  setClipboardBackend({ write: async () => { throw new Error('core down') }, clearIf: async () => false })
  try {
    const notes: string[] = []
    copyOnEvent(copyEvent().e, 'A=1\n', 30, (m) => notes.push(m))
    await vi.advanceTimersByTimeAsync(0)
    expect(notes).toEqual(["Couldn't copy — core down"])
  } finally {
    setClipboardBackend(null)
  }
})
