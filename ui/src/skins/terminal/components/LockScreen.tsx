import { inDesktop } from '../../../core/desktop'
import type { LockState } from '../../../core/hooks/useLock'

/** Covers the window while locked; the page underneath keeps its state. */
export function LockScreen({ l }: { l: LockState }) {
  if (!l.locked) return null
  return (
    <div className="lock-screen" role="dialog" aria-label="locked" data-find-ignore>
      <div className="lock-card">
        <div className="lock-icon" aria-hidden>
          🔒
        </div>
        <strong>$ berglas-ui is locked</strong>
        <span className="muted small">
          {l.why === 'elsewhere'
            ? '# signed out: another browser locked berglas-ui, or the sign-in ran out'
            : l.why === 'idle'
              ? `# locked after ${l.minutes} min without input`
              : '# locked by you'}
        </span>
        {/* never disabled: WebKit draws a disabled button as a native control while the Touch ID sheet has focus */}
        <button className="primary" onClick={l.unlock} aria-busy={l.busy} autoFocus>
          {l.mode === 'touchid' ? 'unlock with touch id…' : l.mode === 'passkey' ? 'unlock with passkey…' : 'unlock'}
        </button>
        {l.busy && <span className="muted small">{l.mode === 'passkey' ? '# waiting for the passkey…' : '# waiting for touch id…'}</span>}
        {/* only once the core said the session ended: a failed sign-out shows its error instead */}
        {l.mode === 'passkey' && !l.busy && l.ended && (
          <span className="muted small">
            {l.why !== 'you'
              ? '# this browser is signed out: nothing here can read your secrets until you unlock'
              : '# every browser is signed out: nothing can read your secrets until a passkey unlocks'}
          </span>
        )}
        {l.mode === 'passkey' && !l.busy && !l.ended && !l.error && <span className="muted small">{'# ending the session…'}</span>}
        {l.mode === 'none' && (
          <span className="muted small">
            {inDesktop() ? "# this only hides the screen: macOS can't check it's you on this mac (no touch id or login password to ask for)" : '# this only hides the screen: berglas-ui runs without passkeys'}
          </span>
        )}
        {l.error && <span className="t-error small">{l.error}</span>}
      </div>
    </div>
  )
}
