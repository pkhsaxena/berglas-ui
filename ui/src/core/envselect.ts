// Copying a drag across rows of a revealed .env table. The cells aren't
// selectable (see td in the skins' css), so the browser's own copy would run
// each key into its value ("FEATURE_REFUNDStrue"). A selection starting inside
// a table marked data-env-copy that covers text of two or more rows, or both
// the key and the value of one row, copies those rows whole, as KEY=value
// lines, values as written in the file. A row counts only if some of its key
// or value text is selected: a drag ending at the very start of a row leaves
// it out. A selection inside one cell, or starting above the table, is left
// to the browser. Being values, these rows are cleared after
// clipboardClearSeconds like every other copy the app makes (useEnvRowsCopy).

import { envLines } from './envcopy'

/** Whether the range covers at least one character of el's text. */
function coversText(range: Range, el: Element | null): boolean {
  if (!el) return false
  const r = document.createRange()
  r.selectNodeContents(el)
  // narrow el's range to where it overlaps the selection; past either end it collapses
  if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset)
  if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset)
  return !r.collapsed && r.toString() !== ''
}

/** The rows the selection covers as KEY=value lines, or null to let the browser copy. */
export function envRowsText(sel: Selection | null): string | null {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  const start = range.startContainer
  const table = (start instanceof Element ? start : start.parentElement)?.closest('table[data-env-copy]')
  if (!table) return null
  const rows: { key: string; value: string; whole: boolean }[] = []
  for (const tr of table.querySelectorAll('tbody tr')) {
    if (!range.intersectsNode(tr)) continue
    const keyEl = tr.querySelector('td.env-key')
    const valEl = tr.querySelector('td.env-val .sel')
    if (keyEl?.textContent == null || valEl?.textContent == null) continue
    const inKey = coversText(range, keyEl)
    const inVal = coversText(range, valEl)
    if (inKey || inVal) rows.push({ key: keyEl.textContent, value: valEl.textContent, whole: inKey && inVal })
  }
  return rows.length >= 2 || rows[0]?.whole ? envLines(rows) : null
}
