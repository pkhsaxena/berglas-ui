// FEATURES.md and the mac app's self-tests must name the same checks: every
// quoted check in a row's "Verified by" cell has to exist in selftest.js or
// selftest-layout.js, and every self-test check has to be named by some row.
// Rows without an app check are allowed for now, but listed on every run.
//
// It lives here, not next to the self-test scripts, because the ui job runs it
// on ubuntu in seconds; the Go package beside the scripts only builds on macOS.
// The ui job also runs when the self-test scripts change (see ci.yml).
import { describe, expect, it } from 'vitest'
import featuresMd from './FEATURES.md?raw'
import selftestFull from '../../../core/cmd/berglas-ui-desktop/selftest.js?raw'
import selftestLayout from '../../../core/cmd/berglas-ui-desktop/selftest-layout.js?raw'

// Self-test checks that are not a feature, so no row names them.
const NOT_FEATURES: Record<string, string> = {
  exception: 'reports a crash of the self-test run itself',
  viewport: 'layout run: notes the window size, always passes',
  'html/body overflow and overscroll': 'layout run: notes the page styles, always passes',
}

type Row = { section: string; feature: string; verified: string; refs: string[] }

const ELLIPSIS = '…'

function rows(md: string): Row[] {
  const out: Row[] = []
  let section = ''
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) section = line.slice(3).trim()
    if (!line.startsWith('| ') || line.startsWith('| Feature |')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    if (cells.length !== 4) throw new Error(`FEATURES.md row has ${cells.length} cells, not 4: ${line.slice(0, 80)}`)
    const verified = cells[3]
    const refs = [...verified.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'))
    out.push({ section, feature: cells[0], verified, refs })
  }
  return out
}

// check('…') and await step('…') in selftest.js; every name must be a plain
// string literal, or this test can't see it
function fullChecks(js: string): string[] {
  const names = [...js.matchAll(/\b(?:check|step)\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\(.)/g, '$1'))
  const unread = [...js.matchAll(/\b(?:check|step)\(\s*([^'\s][^,)]*)/g)].map((m) => m[1]).filter((arg) => arg !== 'name')
  if (unread.length) throw new Error(`selftest.js names a check with something other than a '…' string, which this test can't read: ${unread.join(', ')}`)
  return names
}

// { name: '…' } and { name: `…${x}…` } in selftest-layout.js; a template's
// ${…} parts stand for any text and are shown as …
function layoutChecks(js: string): string[] {
  return [...js.matchAll(/\bname:\s*(['`])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((m) => m[2].replace(/\$\{[^}]*\}/g, ELLIPSIS).replace(/\\(.)/g, '$1'))
}

// … in either name stands for any text
const glob = (s: string, any: string) => new RegExp('^' + s.split(ELLIPSIS).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(any) + '$', 's')
const names = (ref: string, check: string) => ref === check || glob(ref, '.*').test(check) || glob(check, '.+').test(ref)

const features = rows(featuresMd)
const checks = [...new Set([...fullChecks(selftestFull), ...layoutChecks(selftestLayout)])]

describe('FEATURES.md and the mac app self-tests', () => {
  it('reads the table and the self-tests', () => {
    expect(features.length).toBeGreaterThan(50)
    expect(checks.length).toBeGreaterThan(50)
  })

  it('names only self-test checks that exist', () => {
    const missing = features.flatMap((r) => r.refs.filter((ref) => !checks.some((c) => names(ref, c))).map((ref) => `${r.feature}: "${ref}"`))
    expect(missing, 'FEATURES.md names app checks that selftest.js / selftest-layout.js do not have').toEqual([])
  })

  it('names every self-test check in some row', () => {
    const refs = features.flatMap((r) => r.refs)
    const unnamed = checks.filter((c) => !(c in NOT_FEATURES) && !refs.some((ref) => names(ref, c)))
    expect(unnamed, 'self-test checks that no FEATURES.md row names: add them to the row of the feature they test').toEqual([])
  })

  it('keeps the not-a-feature list to checks that exist', () => {
    expect(Object.keys(NOT_FEATURES).filter((n) => !checks.includes(n))).toEqual([])
  })

  it('lists the rows with no app check', () => {
    const none = features.filter((r) => r.refs.length === 0)
    const manual = none.filter((r) => /^manual\b/.test(r.verified))
    const other = none.filter((r) => !manual.includes(r))
    console.info(
      [
        `FEATURES.md: ${features.length} rows, ${features.length - none.length} with an app check; ${checks.length} self-test checks.`,
        `${other.length} rows with no app check:`,
        ...other.map((r) => `  ${r.section} / ${r.feature}: ${r.verified}`),
        `${manual.length} rows checked by hand only:`,
        ...manual.map((r) => `  ${r.section} / ${r.feature}: ${r.verified}`),
      ].join('\n'),
    )
    // allowed for now; the count only keeps the listing honest
    expect(none.length).toBeLessThan(features.length)
  })
})
