// What the editor screen shows and allows, decided once for every skin. Pure:
// no React, no copy and no class names. A skin turns these decisions into its
// own words and markup (see skins/*/components/Editor.tsx); useEditorScreen
// holds the screen's local state and calls these.
import { type KeyChange, matchAgainst } from '../diff'
import { looksLikeEnv } from '../envfile'
import { type Section, sortEnv } from '../envsort'
import type { EnvTone } from '../envtone'
import type { EditPhase } from '../hooks/useEditor'
import { typedConfirm } from '../settings'

/** A section a new key can go into: its id in the picker, and its header's title ('' = the no-section group). */
export type SectionChoice = { value: string; title: string }

/** How one draft key compares with the pinned secret. */
export type PinMark =
  | { kind: 'same' }
  /** in this draft, not in the pinned secret */
  | { kind: 'onlyHere' }
  /** the values differ; `pinned` is the pinned value, to copy across */
  | { kind: 'differs'; quotesOnly: boolean; pinned: string }

/** The one-line comparison with the pinned secret. */
export type PinSummary =
  | { kind: 'exact' }
  /** the same once quotes are ignored; `keys` differ only by quotes */
  | { kind: 'unquoted'; keys: number }
  /** `differ` counts real differences, without the `quotesOnly` ones */
  | { kind: 'differs'; differ: number; quotesOnly: number; missing: number; extra: number }

export type PinView = {
  /** the pinned secret's name */
  name: string
  summary: PinSummary
  /** keys only the pinned secret has, with its values, sorted by key */
  missing: { key: string; value: string }[]
  markFor: (key: string) => PinMark | null
}

export type EditorViewInput = {
  phase: EditPhase
  draft: string
  tone: EnvTone | null
  isProtected: boolean
  readOnly: boolean
  /** what was typed into the confirm box */
  typed: string
  /** a pinned secret to line keys up against; text null when it is hidden or not utf-8 */
  pinned?: { name: string; text: string | null; env: boolean } | null
}

export type EditorView = {
  /** the draft reads as KEY=value lines, so the keys table can show it */
  envAvailable: boolean
  sections: SectionChoice[]
  /** null without a pinned .env secret to compare with, or when the draft isn't .env */
  pin: PinView | null
  save: {
    enabled: boolean
    /** a production secret: the skins mark the button and say "production" */
    prod: boolean
    saving: boolean
    /** read-only by config: disabled whatever was typed */
    readOnly: boolean
  }
  /** a protected secret asks for the confirm word before saving; prod says it is a production secret */
  confirm: { prod: boolean } | null
}

/** A section's id in the picker: its header line, or '-' for the no-section group. */
export const sectionValue = (x: Section) => x.header[0]?.raw ?? '-'

/**
 * Where a new key goes: after the last key of the section picked by `value`,
 * or the end of the file for '' or a section the draft no longer has. Resolved
 * at the moment of adding, since line numbers move as the draft changes.
 */
export function sectionEnd(draft: string, value: string): number | undefined {
  if (!value) return undefined
  return sortEnv(draft).sections.find((x) => sectionValue(x) === value)?.lastKeyIndex
}

/** A typed confirm belongs to the review it was typed in: going back to edit, a reapply or a new draft asks again. */
export const keepsTyped = (phase: EditPhase) => phase === 'review' || phase === 'saving'

/** A key's mark in the keys table: not in the loaded version, or holding a different value than it. */
export function keyMark(ed: { isNewKey: (k: string) => boolean; isChangedKey: (k: string, v: string) => boolean }, key: string, value: string): 'new' | 'changed' | null {
  return ed.isNewKey(key) ? 'new' : ed.isChangedKey(key, value) ? 'changed' : null
}

function pinMark(c: KeyChange | undefined): PinMark | null {
  if (!c) return null
  if (c.kind === 'same') return { kind: 'same' }
  if (c.kind === 'removed') return { kind: 'onlyHere' }
  if (c.kind === 'changed') return { kind: 'differs', quotesOnly: c.quotesOnly, pinned: c.after }
  return null
}

function pinView(draft: string, pinned: NonNullable<EditorViewInput['pinned']>, text: string): PinView {
  const m = matchAgainst(draft, text)
  const summary: PinSummary = m.matches
    ? { kind: 'exact' }
    : m.matchesUnquoted
      ? { kind: 'unquoted', keys: m.quotesOnly }
      : { kind: 'differs', differ: m.differ - m.quotesOnly, quotesOnly: m.quotesOnly, missing: m.missing.length, extra: m.extra }
  return { name: pinned.name, summary, missing: m.missing, markFor: (key) => pinMark(m.byKey.get(key)) }
}

export function editorView(i: EditorViewInput): EditorView {
  const envAvailable = looksLikeEnv(i.draft)
  const sections = envAvailable ? sortEnv(i.draft).sections.map((x) => ({ value: sectionValue(x), title: x.title })) : []
  const pinText = i.pinned?.env && i.pinned.text !== null ? i.pinned.text : null
  const pin = i.pinned && pinText !== null && envAvailable ? pinView(i.draft, i.pinned, pinText) : null
  const prod = i.tone === 'prod'
  const saving = i.phase === 'saving'
  return {
    envAvailable,
    sections,
    pin,
    save: { enabled: !i.readOnly && !saving && (!i.isProtected || typedConfirm(i.typed)), prod, saving, readOnly: i.readOnly },
    confirm: i.isProtected ? { prod } : null,
  }
}
