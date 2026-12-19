// A triple-click in WebKit selects the whole paragraph and runs on past its
// end, so on a wrapped value it filled the box's empty space after the last
// line and copied a trailing newline. On a key or value box (.sel, .k) a
// triple-click selects exactly that box's text instead.

/** Starts the triple-click handler; call once at startup. */
export function enableExactTripleClick() {
  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.detail !== 3 || !(e.target instanceof Element)) return
      const box = e.target.closest('.sel, .k')
      if (!box || box.closest('button, a, input, textarea, [contenteditable]')) return
      e.preventDefault()
      const range = document.createRange()
      range.selectNodeContents(box)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    },
    true,
  )
}

/**
 * Whether text inside `el` is selected: a click that ends a drag across a
 * link's text should leave the selection, not follow the link.
 */
export function hasSelectionIn(el: Element): boolean {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.getRangeAt(0).intersectsNode(el) && sel.toString() !== ''
}
