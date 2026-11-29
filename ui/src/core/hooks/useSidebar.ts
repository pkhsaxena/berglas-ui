import { useEffect } from 'react'
import { onCommand } from '../commands'
import { overlayOpen } from '../overlays'

/**
 * The side bar (sources and the secret list) hidden or shown: the skins'
 * header button, ⌘K, the mac app's View → Hide Side Bar (⌘B), and ⌘B (Ctrl+B)
 * in the page for the browser version (the mac app's menu takes the key
 * first). The state is a config setting, so it survives restarts.
 */
export function useSidebar(collapsed: boolean, setCollapsed: (v: boolean) => void) {
  const toggle = () => setCollapsed(!collapsed)

  // not while locked (the mac app's menu still works then), and the key not
  // from behind a dialog
  useEffect(
    () =>
      onCommand('sidebar', () => {
        if (document.documentElement.dataset.locked === undefined) setCollapsed(!collapsed)
      }),
    [collapsed, setCollapsed],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
      e.preventDefault()
      if (overlayOpen()) return
      setCollapsed(!collapsed)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [collapsed, setCollapsed])

  return { collapsed, toggle, show: () => collapsed && setCollapsed(false) }
}

export type Sidebar = ReturnType<typeof useSidebar>
