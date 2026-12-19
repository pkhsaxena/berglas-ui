import { afterEach, expect, test, vi } from 'vitest'
import { isDesktop, isExternal } from './desktop'

const app = 'wails://wails'

test('mail and other sites leave the app; its own pages stay', () => {
  expect(isExternal('mailto:a@example.com', app)).toBe(true)
  expect(isExternal('https://github.com/x', app)).toBe(true)
  expect(isExternal('/some/route', app)).toBe(false)
  expect(isExternal('wails://wails/x', app)).toBe(false)
  expect(isExternal('javascript:alert(1)', app)).toBe(false)
  expect(isExternal('file:///etc/passwd', app)).toBe(false)
})

afterEach(() => vi.unstubAllGlobals())

const answer = (status: number, body?: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body === undefined ? '' : JSON.stringify(body), { status })))

test("the browser version's answer, an older core's 404 and the app's answer", async () => {
  answer(200, { desktop: false })
  expect(await isDesktop()).toBe(false)
  answer(404, { error: { code: 'not_found', message: 'no such endpoint' } })
  expect(await isDesktop()).toBe(false)
  answer(200, { desktop: true, auth: true, locked: false })
  expect(await isDesktop()).toBe(true)
})
