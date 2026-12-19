// Every copy the app makes goes through here and is cleared from the
// clipboard after the clipboardClearSeconds setting (0 never clears):
// values, keys, whole files and links alike. Clearing only happens if the
// clipboard still holds the copied text, so text the user copied afterwards
// is never wiped. In a browser, reading the clipboard
// needs permission; without it the value is left and the caller is told.

/** Where copies go. The browser's clipboard api by default; the desktop app swaps in its own. */
export type ClipboardBackend = {
  write: (text: string) => Promise<void>
  /** empties the clipboard if it still holds text; says whether it did */
  clearIf: (text: string) => Promise<boolean>
}

const browserClipboard: ClipboardBackend = {
  write: (text) => navigator.clipboard.writeText(text),
  clearIf: async (text) => {
    if ((await navigator.clipboard.readText()) !== text) return false
    await navigator.clipboard.writeText('')
    return true
  },
}

let backend: ClipboardBackend = browserClipboard
let pending: number | undefined

export function setClipboardBackend(b: ClipboardBackend | null) {
  backend = b ?? browserClipboard
}

export async function copySecret(text: string, clearSeconds: number, onNote: (msg: string) => void): Promise<void> {
  await backend.write(text)
  clearLater(text, clearSeconds, onNote)
}

/** Copies text that is not secret (diagnostics): through the same backend, never cleared. */
export const copyText = (text: string): Promise<void> => backend.write(text)

/**
 * Puts `text` on the clipboard in place of what a ⌘C would have copied (see
 * envselect.ts), cleared like copySecret. In the browser it fills the event's
 * own data; with a swapped-in backend (the desktop app, which keeps copies
 * off clipboard history and on this Mac) it goes through that, like every
 * other copy. `onNote` hears a failure too.
 */
export function copyOnEvent(e: ClipboardEvent, text: string, clearSeconds: number, onNote: (msg: string) => void) {
  e.preventDefault()
  if (backend === browserClipboard && e.clipboardData) {
    e.clipboardData.setData('text/plain', text)
    clearLater(text, clearSeconds, onNote)
    return
  }
  copySecret(text, clearSeconds, onNote).catch((err: unknown) => onNote(`Couldn't copy — ${err instanceof Error ? err.message : String(err)}`))
}

/** Clears `text` from the clipboard after clearSeconds, if it is still there. A newer copy replaces the pending clear. */
function clearLater(text: string, clearSeconds: number, onNote: (msg: string) => void) {
  window.clearTimeout(pending)
  if (clearSeconds <= 0) return
  pending = window.setTimeout(async () => {
    try {
      if (await backend.clearIf(text)) onNote('clipboard cleared')
    } catch {
      onNote("couldn't check the clipboard (permission or focus) — the copied value is still there")
    }
  }, clearSeconds * 1000)
}
