import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, globToRegExp, kmsKeyFor, protectedFor, readOnlyFor, type Settings } from './settings'

const s: Settings = {
  ...DEFAULT_SETTINGS,
  protect: ['*-prod-*'],
  sources: [
    { backend: 'storage', parent: 'b1', kmsKey: 'k1', protect: ['root-?'] },
    { backend: 'sm', parent: 'p1', readOnly: true },
  ],
}

test('glob matches like path.Match', () => {
  // [pattern, name, what Go's path.Match answers] (from go run, so the ui and
  // the core agree on what a protect pattern covers)
  const fromGo: [string, string, boolean][] = [
    ["prod-[^t]*", "prod-db", true],
    ["prod-[^t]*", "prod-tls", false],
    ["[!x]y", "zy", false],
    ["[!x]y", "!y", true],
    ["[a-c]x", "bx", true],
    ["[a-c]x", "dx", false],
    ["[^a-c]x", "dx", true],
    ["[\\-]x", "-x", true],
    ["[\\]]x", "]x", true],
    ["a\\*b", "a*b", true],
    ["a\\*b", "axb", false],
    ["a\\db", "adb", true],
    ["a\\db", "a1b", false],
    ["a.b", "axb", false],
    ["*-prod-*", "svc-prod-env", true],
    ["*", "a/b", false],
    ["?", "/", false],
    ["x[.]y", "x.y", true],
    ["x[.]y", "xay", false],
  ]
  for (const [pat, name, want] of fromGo) expect([pat, name, globToRegExp(pat).test(name)]).toEqual([pat, name, want])
  expect(globToRegExp('*-prod-*').test('svc-dev-env')).toBe(false)
})

test('policy helpers', () => {
  expect(protectedFor(s, { backend: 'storage', parent: 'b1', name: 'root-1' })).toBe(true)
  expect(protectedFor(s, { backend: 'storage', parent: 'b2', name: 'root-1' })).toBe(false)
  expect(protectedFor(s, { backend: 'sm', parent: 'x', name: 'a-prod-b' })).toBe(true)
  // like the core: a name with / is matched by its last part too
  expect(protectedFor(s, { backend: 'storage', parent: 'b2', name: 'team/a-prod-b' })).toBe(true)
  expect(protectedFor(s, { backend: 'storage', parent: 'b1', name: 'x/y/root-1' })).toBe(true)
  expect(protectedFor(s, { backend: 'storage', parent: 'b2', name: 'prod/a-dev-b' })).toBe(false)
  expect(readOnlyFor(s, { backend: 'sm', parent: 'p1' })).toBe(true)
  expect(readOnlyFor(s, { backend: 'storage', parent: 'b1' })).toBe(false)
  expect(readOnlyFor({ ...s, readOnly: true }, { backend: 'storage', parent: 'b1' })).toBe(true)
  expect(kmsKeyFor(s, { backend: 'storage', parent: 'b1' })).toBe('k1')
})
