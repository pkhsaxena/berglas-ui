import { useEffect } from 'react'
import { clearLater } from '../clipboard'
import { envRowsText } from '../envselect'

/**
 * ⌘C over two or more rows of a revealed .env table copies them as KEY=value
 * lines (see envselect.ts), cleared after clearSeconds like the Copy buttons'
 * copies; `onNote` hears when it is cleared.
 */
export function useEnvRowsCopy(clearSeconds: number, onNote: (msg: string) => void) {
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const text = envRowsText(window.getSelection())
      if (text === null || !e.clipboardData) return
      e.clipboardData.setData('text/plain', text)
      e.preventDefault()
      clearLater(text, clearSeconds, onNote)
    }
    document.addEventListener('copy', onCopy)
    return () => document.removeEventListener('copy', onCopy)
  }, [clearSeconds, onNote])
}
