// Copying a drag across rows of a revealed .env table. The cells aren't
// selectable (see td in the skins' css), so the browser's own copy would run
// each key into its value ("FEATURE_REFUNDStrue"). A selection that touches
// two or more rows of a table marked data-env-copy, starting inside it, copies
// those rows whole, as KEY=value lines, values as written in the file. A
// selection inside one row, or starting above the table, is left to the browser.
// Being values, these rows are cleared after clipboardClearSeconds like every
// other copy the app makes (useEnvRowsCopy).

import { envLines } from './envcopy'

/** The rows the selection touches as KEY=value lines, or null to let the browser copy. */
export function envRowsText(sel: Selection | null): string | null {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  const start = range.startContainer
  const table = (start instanceof Element ? start : start.parentElement)?.closest('table[data-env-copy]')
  if (!table) return null
  const pairs: { key: string; value: string }[] = []
  for (const tr of table.querySelectorAll('tbody tr')) {
    if (!range.intersectsNode(tr)) continue
    const key = tr.querySelector('td.env-key')?.textContent
    const value = tr.querySelector('td.env-val .sel')?.textContent
    if (key != null && value != null) pairs.push({ key, value })
  }
  return pairs.length >= 2 ? envLines(pairs) : null
}
