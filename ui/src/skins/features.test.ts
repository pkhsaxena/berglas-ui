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

// in a FEATURES.md name, any text; in a layout check, a ${…} part of its name
const ELLIPSIS = '…'

type Row = { section: string; feature: string; verified: string; refs: string[] }

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' }
const unescape = (s: string) => s.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c)

// a commented-out check is not a check
const withoutComments = (js: string) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function rows(md: string): Row[] {
  const out: Row[] = []
  let section = ''
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) section = line.slice(3).trim()
    if (!line.startsWith('| ') || line.startsWith('| Feature |')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    if (cells.length !== 4) throw new Error(`FEATURES.md row has ${cells.length} cells, not 4: ${line.slice(0, 80)}`)
    const verified = cells[3]
    const refs = [...verified.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => unescape(m[1]))
    out.push({ section, feature: cells[0], verified, refs })
  }
  return out
}

// check('…') and await step('…') in selftest.js. Every name must be a plain
// string literal, or this test can't see it; the one exception is step()'s
// own check(name, …), which reports the name step() was given.
function fullChecks(js: string): string[] {
  const code = withoutComments(js)
  const unread = [...code.matchAll(/\b(?:check|step)\s*\(\s*([^'\s][^,)]*)/g)].map((m) => m[1]).filter((arg) => arg !== 'name')
  if (unread.length) throw new Error(`selftest.js names a check with something other than a '…' string, which this test can't read: ${unread.join(', ')}`)
  return [...code.matchAll(/\b(?:check|step)\s*\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => unescape(m[1]))
}

// { name: '…' } and { name: `…${x}…` } in selftest-layout.js; a template's
// ${…} parts become …
function layoutChecks(js: string): string[] {
  const code = withoutComments(js)
  const unread = [...code.matchAll(/\bname:\s*([^'`\s].*?)[,}]/g)].map((m) => m[1])
  if (unread.length) throw new Error(`selftest-layout.js names a check with something other than a '…' or \`…\` string, which this test can't read: ${unread.join(', ')}`)
  return [...code.matchAll(/\bname:\s*(['`])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((m) => {
    const name = unescape(m[2].replace(/\$\{[^{}]*\}/g, ELLIPSIS))
    if (name.includes('${') || name.includes('}')) throw new Error(`selftest-layout.js check name too complex for this test to read: ${m[2]}`)
    return name
  })
}

// a name with its … parts as regex groups of `any`
const glob = (s: string, any: string) => new RegExp('^' + s.split(ELLIPSIS).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(`(${any})`) + '$', 's')

// Does a FEATURES.md name refer to this check? Either the name's … covers part
// of the check's name, or the check is a layout template whose … parts the
// name fills in with labels the layout script really uses ('side bar hidden').
function covers(ref: string, check: string): boolean {
  if (ref === check || glob(ref, '.*').test(check)) return true
  const filled = glob(check, '.+').exec(ref)
  return !!filled && filled.slice(1).every((label) => selftestLayout.includes(`'${label}'`))
}

const features = rows(featuresMd)
const checks = [...new Set([...fullChecks(selftestFull), ...layoutChecks(selftestLayout)])]

describe('FEATURES.md and the mac app self-tests', () => {
  it('reads the table and the self-tests', () => {
    expect(features.length).toBeGreaterThan(50)
    expect(checks.length).toBeGreaterThan(50)
  })

  it('names only self-test checks that exist', () => {
    const missing = features.flatMap((r) => r.refs.filter((ref) => !checks.some((c) => covers(ref, c))).map((ref) => `${r.feature}: "${ref}"`))
    expect(missing, 'FEATURES.md names app checks that selftest.js / selftest-layout.js do not have').toEqual([])
  })

  // so a short "edit: …" can't quietly stand for every edit check, today's and later ones
  it('lets a … name stand for one check only', () => {
    const broad = features.flatMap((r) =>
      r.refs.filter((ref) => ref.includes(ELLIPSIS)).flatMap((ref) => {
        const hits = checks.filter((c) => covers(ref, c))
        return hits.length > 1 ? [`${r.feature}: "${ref}" covers ${hits.length} checks`] : []
      }),
    )
    expect(broad).toEqual([])
  })

  it('names every self-test check in some row', () => {
    const refs = features.flatMap((r) => r.refs)
    const unnamed = checks.filter((c) => !(c in NOT_FEATURES) && !refs.some((ref) => covers(ref, c)))
    expect(unnamed, 'self-test checks that no FEATURES.md row names: add them to the row of the feature they test').toEqual([])
  })

  it('keeps the not-a-feature list to checks that exist', () => {
    expect(Object.keys(NOT_FEATURES).filter((n) => !checks.includes(n))).toEqual([])
  })

  // a report, not a check: rows without an app check are allowed for now.
  // npm test runs vitest with --silent=false so it shows on a passing run.
  it('lists the rows with no app check', () => {
    const withoutAppCheck = features.filter((r) => r.refs.length === 0)
    const byHand = withoutAppCheck.filter((r) => /^manual\b/.test(r.verified))
    const otherTests = withoutAppCheck.filter((r) => !byHand.includes(r))
    const line = (r: Row) => `  ${r.section} / ${r.feature}: ${r.verified}`
    console.info(
      [
        `FEATURES.md: ${features.length} rows, ${features.length - withoutAppCheck.length} with an app check; ${checks.length} self-test checks.`,
        `${otherTests.length} rows with no app check:`,
        ...otherTests.map(line),
        `${byHand.length} rows checked by hand only:`,
        ...byHand.map(line),
      ].join('\n'),
    )
  })
})
