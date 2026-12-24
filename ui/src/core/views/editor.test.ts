import { describe, expect, it } from 'vitest'
import { editorView, type EditorViewInput, keepsTyped, keyMark, sectionEnd } from './editor'

const env = 'A=1\nB=2\n'
const base: EditorViewInput = { phase: 'review', draft: env, tone: null, isProtected: false, readOnly: false, typed: '' }
const view = (over: Partial<EditorViewInput>) => editorView({ ...base, ...over })

describe('editorView: save', () => {
  it('saves an ordinary secret from the review', () => {
    expect(view({}).save).toEqual({ enabled: true, prod: false, saving: false, readOnly: false })
    expect(view({}).confirm).toBeNull()
  })
  it('holds a protected secret until the confirm word is typed, in any case and spacing', () => {
    expect(view({ isProtected: true }).save.enabled).toBe(false)
    expect(view({ isProtected: true, typed: 'confir' }).save.enabled).toBe(false)
    expect(view({ isProtected: true, typed: '  Confirm ' }).save.enabled).toBe(true)
  })
  it('never saves while saving or on a read-only source, whatever was typed', () => {
    expect(view({ phase: 'saving' }).save).toMatchObject({ enabled: false, saving: true })
    expect(view({ readOnly: true, isProtected: true, typed: 'confirm' }).save).toMatchObject({ enabled: false, readOnly: true })
  })
  it('marks production, and its confirm says it is a production secret', () => {
    expect(view({ tone: 'prod' }).save.prod).toBe(true)
    expect(view({ tone: 'prod', isProtected: true }).confirm).toEqual({ prod: true })
    expect(view({ tone: 'staging', isProtected: true }).confirm).toEqual({ prod: false })
    expect(view({ tone: 'staging' }).save.prod).toBe(false)
  })
})

describe('keepsTyped', () => {
  it('keeps the typed confirm only through the review it was typed in', () => {
    expect(keepsTyped('review')).toBe(true)
    expect(keepsTyped('saving')).toBe(true)
    for (const p of ['idle', 'loading', 'editing', 'conflict'] as const) expect(keepsTyped(p)).toBe(false)
  })
})

describe('editorView: sections', () => {
  const sectioned = 'TOP=0\n\n# Server\nHOST=h\nPORT=1\n\n# Database\nDB_URL=u\n'
  it('lists the sections a new key can go into, by header, in sortEnv order', () => {
    expect(view({ draft: sectioned }).sections).toEqual([
      { value: '-', title: '' },
      { value: '# Database', title: 'Database' },
      { value: '# Server', title: 'Server' },
    ])
  })
  it('offers none for a value that is not .env', () => {
    const v = view({ draft: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n' })
    expect(v.envAvailable).toBe(false)
    expect(v.sections).toEqual([])
  })
  it('puts a new key after its section, or at the end of the file', () => {
    expect(sectionEnd(sectioned, '# Server')).toBe(4)
    expect(sectionEnd(sectioned, '# Database')).toBe(7)
    expect(sectionEnd(sectioned, '')).toBeUndefined()
    expect(sectionEnd(sectioned, '# Gone')).toBeUndefined()
  })
})

describe('editorView: pinned', () => {
  const pin = (text: string | null, env = true) => ({ name: 'orders-staging-env', text, env })
  it('compares only with a revealed .env pin, and only a .env draft', () => {
    expect(view({}).pin).toBeNull()
    expect(view({ pinned: pin(null) }).pin).toBeNull()
    expect(view({ pinned: pin('A=1\n', false) }).pin).toBeNull()
    expect(view({ draft: 'not env', pinned: pin('A=1\n') }).pin).toBeNull()
  })
  it('says when the draft matches exactly, or apart from quotes', () => {
    expect(view({ pinned: pin('A=1\nB=2\n') }).pin?.summary).toEqual({ kind: 'exact' })
    expect(view({ pinned: pin('A="1"\nB=2\n') }).pin?.summary).toEqual({ kind: 'unquoted', keys: 1 })
  })
  it('counts real differences apart from quote-only ones, and marks each key', () => {
    const p = view({ draft: 'A=1\nB=2\nC=3\nD=4\n', pinned: pin('A=1\nB="2"\nC=x\nE=5\n') }).pin!
    expect(p.name).toBe('orders-staging-env')
    expect(p.summary).toEqual({ kind: 'differs', differ: 1, quotesOnly: 1, missing: 1, extra: 1 })
    expect(p.missing).toEqual([{ key: 'E', value: '5' }])
    expect(p.markFor('A')).toEqual({ kind: 'same' })
    expect(p.markFor('B')).toEqual({ kind: 'differs', quotesOnly: true, pinned: '"2"' })
    expect(p.markFor('C')).toEqual({ kind: 'differs', quotesOnly: false, pinned: 'x' })
    expect(p.markFor('D')).toEqual({ kind: 'onlyHere' })
    expect(p.markFor('E')).toBeNull()
  })
})

describe('keyMark', () => {
  const ed = { isNewKey: (k: string) => k === 'NEW', isChangedKey: (k: string, v: string) => k === 'A' && v !== '1' }
  it('marks keys the loaded version lacks as new, and changed values as changed', () => {
    expect(keyMark(ed, 'NEW', 'x')).toBe('new')
    expect(keyMark(ed, 'A', '2')).toBe('changed')
    expect(keyMark(ed, 'A', '1')).toBeNull()
  })
})
