// "Copy diagnostics" (Settings → About): plain text for a bug report. It is
// built only from the core's diagnostics (counts and yes/no, see the core's
// diagnostics.go), the skin's own names for itself and its theme, the
// browser's user agent, and the last failed call's kind and endpoint. It
// never holds a bucket, project, secret or account name, or Google's text.
import type { Diagnostics, LastApiError } from './api'
import { ago } from './time'

export type DiagnosticsUI = {
  /** "mac app" or "browser version" */
  app: string
  /** the browser's user agent; empty in the mac app */
  browser: string
  /** the skin's and theme's names as the skin knows them, never config text */
  skin: string
  theme: string
  lastError: LastApiError | null
}

const yn = (b: boolean) => (b ? 'yes' : 'no')
const BACKENDS: Record<string, string> = { storage: 'Cloud Storage', sm: 'Secret Manager', other: 'other' }

export function diagnosticsText(d: Diagnostics, ui: DiagnosticsUI): string {
  const sources = Object.entries(d.sources)
    .filter(([, n]) => n > 0)
    .map(([b, n]) => `${n} ${BACKENDS[b] ?? 'other'}`)
  const e = ui.lastError
  const lines = [
    'berglas-ui diagnostics',
    `version: ${d.version} (${ui.app}${d.demo ? ', demo' : ''})`,
    `system: ${d.os}/${d.arch}, ${d.go}`,
    ...(ui.browser ? [`browser: ${ui.browser}`] : []),
    `skin: ${ui.skin}, theme: ${ui.theme}`,
    `sources: ${sources.length ? sources.join(', ') : 'none'}; read-only: ${d.readOnlySources}`,
    `safety: read-only everywhere: ${yn(d.readOnly)}; protected patterns: ${d.protectPatterns}; lock after: ${d.lockAfterMinutes ? `${d.lockAfterMinutes} min` : 'never'}`,
    `identity: impersonation: ${yn(d.impersonation)}; quota project: ${yn(d.quotaProject)}; GOOGLE_APPLICATION_CREDENTIALS set: ${yn(d.credentialsFile)}`,
    `passkeys: ${d.passkeys ? 'on' : 'off'}; watched secrets: ${d.watched}`,
    `last error: ${e ? `${e.code} (${e.status || 'no answer'}) from ${e.path}, ${ago(new Date(e.at).toISOString())}` : 'none since this page loaded'}`,
  ]
  return lines.join('\n') + '\n'
}
