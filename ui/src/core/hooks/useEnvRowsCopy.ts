import { useEffect } from 'react'
import { clearLater } from '../clipboard'
import { envRowsText } from '../envselect'

/** Copies a drag across .env rows as KEY=value lines (see envselect.ts), cleared like any copy. */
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
