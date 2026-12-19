import { type ReactNode, useEffect, useState } from 'react'
import { type Ref, refString, versionOf } from '../../../core/api'
import { envOf, toneOfSecret } from '../../../core/envtone'
import { useDelete } from '../../../core/hooks/useDelete'
import { useEditor } from '../../../core/hooks/useEditor'
import { useExport } from '../../../core/hooks/useExport'
import type { DroppedFile } from '../../../core/hooks/useFileDrop'
import { type Pinned, pinnedId } from '../../../core/hooks/usePinned'
import { useSecret } from '../../../core/hooks/useSecret'
import { protectedFor, readOnlyFor, useSettings, useStamp } from '../../../core/settings'
import { ago } from '../../../core/time'
import { EnvBadge, EnvBanner, ErrorText, LockIcon, PaneHead } from './bits'
import { CompareWithPinned } from './CompareWithPinned'
import { DeleteSecret } from './DeleteSecret'
import { ExportSecret } from './ExportSecret'
import { Editor } from './Editor'
import { Value } from './Value'
import { Versions } from './Versions'

type Props = {
  base: Ref // backend + parent + name, no version
  /** the source's group pattern, for the environment */
  group?: string
  onToast: (msg: string) => void
  onDeleted: () => void
  /** a save made a new version: the secret list (its version and age) is now out of date */
  onSaved?: () => void
  /** told when the editor opens and closes, so the view tabs can wait for it */
  onEditing?: (editing: boolean) => void
  /** what an edit in progress would lose (null when there is nothing unsaved), for the leave guard */
  onDirty?: (what: string | null) => void
  /** the pinned value, if any, shown beside this secret */
  pinned: Pinned | null
  onPin: (p: Pinned) => void
  /** normal width: show only the versions pane (the Versions tab) */
  showVersions: boolean
  /** view tabs, set into the header of whichever pane is on top */
  titleTabs?: ReactNode
  /** zoomed out while comparing: tabs in the versions column's header */
  wideTabs?: ReactNode
  /** zoomed out while comparing: the overview or matrix shown in place of versions */
  wideAlt?: ReactNode
  /** a dropped file to open in the editor as the new value (once) */
  dropped?: DroppedFile | null
  onDroppedUsed?: () => void
  /** favourite and watch toggles in the header */
  marks?: { favorite: boolean; watched: boolean; onFavorite: () => void; onWatch: () => void; onCopyLink: () => void; onDuplicate?: () => void }
}

export function SecretDetail({ base, group, onToast, onDeleted, onSaved, onEditing, onDirty, pinned, onPin, showVersions, titleTabs, wideTabs, wideAlt, dropped, onDroppedUsed, marks }: Props) {
  const s = useSecret(base, onToast)
  const { shown, revealed, hide } = s
  const ed = useEditor(
    base,
    (saved) => {
      s.selectVersion('')
      s.saved(saved)
      onToast('Saved')
      onSaved?.()
    },
    s.latestId,
  )
  const editing = ed.phase !== 'idle'
  useEffect(() => {
    onEditing?.(editing)
    return () => onEditing?.(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])
  // a draft that differs from the loaded value is unsaved work
  const dirty = editing && ed.phase !== 'loading' && !ed.unchanged
  useEffect(() => {
    onDirty?.(dirty ? `your changes to ${base.name}` : null)
    return () => onDirty?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, base.name])
  // the exact version on screen, so the file holds what was revealed
  const shownRef: Ref = { ...base, version: shown ? versionOf(shown) : undefined }
  const x = useExport(shownRef, onToast, !!revealed)
  // a dropped file opens the editor with its text as the draft; the review is the confirmation
  useEffect(() => {
    if (!dropped) return
    onDroppedUsed?.()
    void ed.start(undefined, dropped)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped])
  const [comparing, setComparing] = useState(false)
  const pinnedOther =
    pinned && !(pinned.ref.backend === base.backend && pinned.ref.parent === base.parent && pinned.ref.name === base.name) ? pinned : null
  const del = useDelete(base, () => {
    onToast('Deleted')
    onDeleted()
  })
  const settings = useSettings()
  const stamp = useStamp()
  const readOnly = readOnlyFor(settings, base)
  const isProtected = protectedFor(settings, base)
  const tone = toneOfSecret(base.name, group)
  const envName = envOf(base.name, group)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hide])

  const copy = async (text?: string) => {
    if (await s.copy(text)) onToast(settings.clipboardClearSeconds > 0 ? `Copied · clears in ${settings.clipboardClearSeconds}s` : 'Copied')
  }

  if (editing) {
    return (
      <div className="right single">
        <Editor base={base} ed={ed} pinned={pinnedOther} titleTabs={titleTabs} tone={tone} />
      </div>
    )
  }

  const mode = (showVersions ? ' show-versions' : revealed || comparing ? ' revealed' : '') + (wideAlt ? ' alt-wide' : '')
  // a pin names its exact version, so a newer one arriving later doesn't change what it points to
  const pinRef = shown ? { ...s.ref, version: versionOf(shown) } : s.ref
  const isPinned = !!pinned && pinnedId(pinned) === refString(pinRef)
  return (
    <div className={`right${mode}`}>
      <div className="pane secret-pane">
        <EnvBanner tone={tone} isProtected={isProtected} readOnly={readOnly} />
        <PaneHead
          tabs={showVersions ? undefined : titleTabs}
          name={base.name}
          title={<span className="mono">{base.name}</span>}
          actions={
            <>
              {marks && (
                <>
                  <button className="icon-btn star" aria-pressed={marks.favorite} aria-label={marks.favorite ? 'remove from favourites' : 'add to favourites'} title={marks.favorite ? 'Remove from favourites' : 'Add to favourites'} onClick={marks.onFavorite}>
                    {marks.favorite ? '★' : '☆'}
                  </button>
                  <button className="btn small-btn" aria-pressed={marks.watched} onClick={marks.onWatch} title="Notify me when this secret gets a new version (mac app)">
                    {marks.watched ? 'Watching' : 'Watch'}
                  </button>
                  <button className="btn small-btn" onClick={marks.onCopyLink} title="Copy a berglas-ui:// link that opens this secret in the mac app (no value in it)">
                    Copy link
                  </button>
                  {marks.onDuplicate && (
                    <button className="btn small-btn" onClick={marks.onDuplicate} title="Start a new secret from this one's current value, in any source">
                      Duplicate…
                    </button>
                  )}
                </>
              )}
              <EnvBadge tone={tone} label={envName} />
              {isProtected && tone !== 'prod' && (
                <span className="badge warn">
                  <LockIcon size={11} /> protected
                </span>
              )}
            </>
          }
        />
        <div className="body">
          {s.versionsError ? (
            <div role="alert" className="bad-text">
              Couldn't load this secret — {s.versionsError}
            </div>
          ) : s.versions === null ? (
            <div className="muted">Loading details…</div>
          ) : !shown ? (
            <div className="muted">No versions found — the secret may have just been deleted. Refresh the list.</div>
          ) : (
            <div>
              <div className="kv">
                <span>{base.backend === 'storage' ? 'Generation' : 'Version'}</span>
                <span>
                  <span className="mono">{versionOf(shown)}</span> {s.isLatest ? <span className="badge good">latest</span> : <span className="badge warn">older version</span>}
                </span>
              </div>
              <div className="kv">
                <span>Updated</span>
                <span>
                  {stamp(shown.updatedAt)} <span className="muted">· {ago(shown.updatedAt)}</span>
                </span>
              </div>
              {shown.kmsKey && (
                <div className="kv">
                  <span>KMS key</span>
                  <span className="mono small">{shown.kmsKey}</span>
                </div>
              )}
              {base.backend === 'sm' && (
                <div className="kv">
                  <span>Replication</span>
                  <span>{shown.locations?.length ? shown.locations.join(', ') : 'automatic'}</span>
                </div>
              )}
              <div className="kv">
                <span>Location</span>
                <span className="mono small">{refString(s.ref)}</span>
              </div>
            </div>
          )}

          <div className="row" style={{ marginTop: 12 }}>
            {revealed ? (
              <button className="btn" onClick={hide}>
                Hide
              </button>
            ) : (
              <button className="btn primary" onClick={s.reveal} disabled={s.busy || !shown}>
                {s.busy ? 'Decrypting…' : 'Reveal'}
              </button>
            )}
            <button className="btn" onClick={() => copy(revealed?.text ?? undefined)} disabled={s.busy || !shown}>
              Copy value
            </button>
            {shown && !(revealed && revealed.text === null) && (
              <button
                className="btn"
                onClick={() => onPin({ ref: pinRef, secret: shown, value: revealed })}
                disabled={isPinned}
                title={revealed ? 'keep this value on screen while you open another secret' : 'keep this version on screen, still hidden; compare another secret against it'}
              >
                {isPinned ? 'Pinned' : 'Pin'}
              </button>
            )}
            {revealed && shown && !x.open && (
              <button className="btn" onClick={x.start} title="save this version's value to a file, as plain text">
                Save to file…
              </button>
            )}
            <span className="spacer" />
            {readOnly && <span className="muted small">Read-only by config</span>}
            {shown && !readOnly && (
              <button
                className={tone === 'prod' ? 'btn prod' : 'btn'}
                onClick={() => {
                  hide()
                  void ed.start(s.isLatest ? undefined : versionOf(shown))
                }}
              >
                {s.isLatest ? (tone === 'prod' ? 'Edit production…' : 'Edit…') : 'Restore this version…'}
              </button>
            )}
            {shown && !readOnly && !del.open && (
              <button className="btn danger" onClick={del.start}>
                Delete…
              </button>
            )}
          </div>
          <ErrorText>{s.error || ed.error}</ErrorText>

          {/* confirmations sit above the value, so a long key list never hides them */}
          {revealed && <ExportSecret target={shownRef} x={x} prod={tone === 'prod'} />}
          <DeleteSecret base={base} versions={s.versions?.length ?? null} del={del} />
          {pinnedOther && <CompareWithPinned key={pinnedId(pinnedOther)} pinned={pinnedOther} base={base} latestId={s.latestId} onShowingChange={setComparing} />}
          <Value value={revealed} onCopy={copy} against={pinnedOther} />
        </div>
      </div>
      <Versions base={base} versions={s.versions} versionsError={s.versionsError} shown={shown} onView={s.selectVersion} titleTabs={showVersions ? titleTabs : undefined} wideTabs={wideTabs} />
      {wideAlt && <div className="wide-alt">{wideAlt}</div>}
    </div>
  )
}
