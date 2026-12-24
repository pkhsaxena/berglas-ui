import { type ReactNode, useRef } from 'react'
import { type Ref, refString } from '../../../core/api'
import type { EnvTone } from '../../../core/envtone'
import { pastedSummary, type useEditor } from '../../../core/hooks/useEditor'
import { useEditorScreen } from '../../../core/hooks/useEditorScreen'
import { useKeyInput } from '../../../core/hooks/useKeyInput'
import { useValueField } from '../../../core/hooks/useValueField'
import type { Pinned } from '../../../core/hooks/usePinned'
import { CONFIRM_WORD } from '../../../core/settings'
import type { PinMark } from '../../../core/views/editor'
import { ConfirmName, EnvBadge, EnvBanner, EnvPair, ErrorText, KeyText, PaneHead } from './bits'
import { DiffView } from './DiffView'
import { EnvWarnings } from './EnvWarnings'
import { EnvRows, OrderToggle } from './EnvRows'
import { Select } from './Select'

// a value, wrapping onto more lines as it grows instead of being cut off; Shift+Enter adds a line break (see useValueField)
function ValueField({ label, value, onChange, onEnter, placeholder }: { label: string; value: string; onChange: (v: string) => void; onEnter?: () => void; placeholder?: string }) {
  return <textarea className="value-field" rows={1} aria-label={label} placeholder={placeholder} {...useValueField(value, onChange, onEnter)} />
}

// a key name, editable in place (see useKeyInput); keys the loaded version doesn't have are marked new, ones whose value differs from it changed
function KeyInput({ k, rename, mark }: { k: string; rename: (key: string) => string; mark: 'new' | 'changed' | null }) {
  const { inputProps, error } = useKeyInput(k, rename)
  return (
    <>
      <span className="key-edit">
        <textarea className="key-input" aria-label={`name of ${k}`} {...inputProps} />
        {mark === 'new' && <span className="new-badge">new</span>}
        {mark === 'changed' && <span className="changed-badge" title="differs from the saved version">changed</span>}
      </span>
      {error && <div className="bad-text small key-error">{error}</div>}
    </>
  )
}

type Props = {
  base: Ref
  ed: ReturnType<typeof useEditor>
  /** a pinned .env secret to line keys up against and copy values from */
  pinned?: Pinned | null
  /** view tabs, shown in the header */
  titleTabs?: ReactNode
  tone: EnvTone | null
}

export function Editor({ base, ed, pinned, titleTabs, tone }: Props) {
  const addForm = useRef<HTMLFormElement>(null)
  const v = useEditorScreen(base, ed, pinned, tone)
  const { envOrder, isProtected, readOnly, markOf, pin: vs } = v
  const f = v.addForm

  if (ed.phase === 'idle') return null
  const head = (
    <>
      <EnvBanner tone={tone} isProtected={isProtected} readOnly={readOnly} />
      <PaneHead
        tabs={titleTabs}
        name={base.name}
        title={
          <>
            Edit · <span className="mono">{base.name}</span>
          </>
        }
        actions={<EnvBadge tone={tone} />}
      />
    </>
  )
  if (ed.phase === 'loading') {
    return (
      <div className="pane">
        {head}
        <div className="body muted">Decrypting the latest version…</div>
      </div>
    )
  }

  const target = refString({ ...base, version: undefined })
  const envAvailable = v.envAvailable
  const sections = v.sections.map((x) => ({ value: x.value, label: x.title || 'No section' }))

  const pinMark = (c: PinMark | null, line: number) => {
    if (!c) return null
    if (c.kind === 'same') return <span className="good-text" title="same as pinned">=</span>
    if (c.kind === 'onlyHere') return <span className="muted" title="not in the pinned secret">+ only here</span>
    return (
      <>
        {c.quotesOnly ? (
          <span className="muted" title={`same value, only the quotes differ (pinned: ${c.pinned})`}>
            ≈ quotes{' '}
          </span>
        ) : (
          <span className="warn-text" title="differs from pinned">
            ≠{' '}
          </span>
        )}
        <button className="link" onClick={() => ed.edits.setLineValue(line, c.pinned)} title="set to the pinned value">
          Use pinned
        </button>
      </>
    )
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    f.submit()
  }

  return (
    <div className="pane">
      {head}
      <div className="body">
        <div className="muted small">
          {ed.fromFile ? `Replacing #${ed.loadedVersion} with the dropped file ${ed.fromFile}. Review the changes before saving.` : ed.restoredFrom ? `Restoring #${ed.restoredFrom} over the latest, #${ed.loadedVersion}.` : `Editing #${ed.loadedVersion} of ${target}.`}
        </div>

        {ed.phase === 'editing' && (
          <>
            <div className="row">
              <div className="seg" role="tablist" aria-label="editor mode">
                <button role="tab" aria-selected={ed.mode === 'env'} disabled={!envAvailable} onClick={() => ed.setMode('env')}>
                  Keys
                </button>
                <button role="tab" aria-selected={ed.mode === 'raw'} onClick={() => ed.setMode('raw')}>
                  Raw
                </button>
              </div>
              {ed.mode === 'env' && <OrderToggle />}
              <span className="muted small">
                {ed.mode === 'env'
                  ? envOrder === 'sorted'
                    ? 'Shown sorted; saving keeps the file order, and editing a value rewrites only its own line. Paste KEY=value lines to add them; Shift+Enter breaks a line in a value.'
                    : 'Editing a value rewrites only its own line. Paste KEY=value lines to add them; Shift+Enter breaks a line in a value.'
                  : 'The whole value, exactly as stored.'}
              </span>
            </div>
            {vs && (
              <div className={vs.summary.kind !== 'differs' ? 'good-text' : 'muted small'} style={{ marginBottom: 8 }}>
                {vs.summary.kind === 'exact'
                  ? `✓ Matches pinned ${vs.name} exactly`
                  : vs.summary.kind === 'unquoted'
                    ? `✓ Matches pinned ${vs.name} apart from quoting on ${vs.summary.keys} key${vs.summary.keys === 1 ? '' : 's'} (≈)`
                    : `Compared with pinned ${vs.name}: ${vs.summary.differ} differ${vs.summary.quotesOnly ? ` · ${vs.summary.quotesOnly} only by quotes` : ''} · ${vs.summary.missing} missing · ${vs.summary.extra} only here`}
              </div>
            )}

            {ed.mode === 'env' && ed.env ? (
              <div
                className="env-edit"
                onPaste={(e) => {
                  // KEY=value lines become keys (see envfile pastedPairs); anything else pastes as usual
                  const intoValue = !!(e.target as HTMLElement).closest('textarea.value-field')
                  if (ed.edits.pasteKeys(e.clipboardData.getData('text/plain'), intoValue)) e.preventDefault()
                }}
              >
                {ed.pasted && (
                  <div className="row paste-note" role="status">
                    <span className="muted small">{pastedSummary(ed.pasted)}</span>
                    <button className="link" onClick={ed.dismissPasted} aria-label="dismiss">
                      ×
                    </button>
                  </div>
                )}
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Value</th>
                        {vs && <th title={`compared with pinned ${vs.name}`}>vs pinned</th>}
                        <th />
                      </tr>
                    </thead>
                    <EnvRows
                      text={ed.draft}
                      order={envOrder}
                      tail={ed.addedKeys}
                      gone={ed.removedKeys.map((r) => (
                        <tr key={`gone-${r.key}`} className="env-removed">
                          <td className="env-key">
                            <span className="key-edit">
                              <KeyText k={r.key} />
                              <span className="removed-badge" title="not in the draft: saving deletes it">
                                removed
                              </span>
                            </span>
                          </td>
                          <td className="env-val removed-val">
                            <span className="sel">{r.value}</span>
                          </td>
                          {vs && <td />}
                          <td>
                            <button className="link" onClick={() => ed.edits.restoreKey(r.key)} aria-label={`restore ${r.key}`} title="put it back where it was">
                              Restore
                            </button>
                          </td>
                        </tr>
                      ))}
                      cols={vs ? 4 : 3}
                      renderPair={(l, i) => (
                        <tr key={i} className={markOf(l.key, l.value) ? `env-${markOf(l.key, l.value)}` : undefined}>
                          <td className="env-key">
                            <KeyInput k={l.key} rename={(key) => ed.edits.renameKey(i, key)} mark={markOf(l.key, l.value)} />
                          </td>
                          <td className="input-cell" style={{ width: '100%' }}>
                            <ValueField label={`value of ${l.key}`} value={l.value} onChange={(v) => ed.edits.setLineValue(i, v)} />
                          </td>
                          {vs && <td className="marks">{pinMark(vs.markFor(l.key), i)}</td>}
                          <td>
                            <button className="link" onClick={() => ed.edits.removeLine(i)} aria-label={`remove ${l.key}`}>
                              Remove
                            </button>
                          </td>
                        </tr>
                      )}
                    />
                  </table>
                </div>
                {vs && vs.missing.length > 0 && (
                  <div className="section">
                    <div className="row pin-missing-head">
                      <h3 style={{ margin: 0 }}>Only in pinned</h3>
                      <button className="link" onClick={() => ed.edits.setKeys(vs.missing)}>
                        Add all {vs.missing.length}
                      </button>
                    </div>
                    <ul className="clean pin-missing">
                      {vs.missing.map((m) => (
                        <li key={m.key}>
                          <EnvPair k={m.key} v={m.value} />
                          <button className="link" onClick={() => ed.edits.setKeys([m])} aria-label={`add ${m.key} from pinned`}>
                            Add
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <form className="row" onSubmit={add} ref={addForm}>
                  <input aria-label="new key" placeholder="NEW_KEY" value={f.key} onChange={(e) => f.setKey(e.target.value)} spellCheck={false} autoComplete="off" style={{ flex: '0 1 22ch' }} className="mono" />
                  <span className="new-value">
                    <ValueField label="new value" placeholder="value" value={f.value} onChange={f.setValue} onEnter={() => addForm.current?.requestSubmit()} />
                  </span>
                  {sections.length > 0 && (
                    <label className="muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      in
                      <Select ariaLabel="section for the new key" value={f.section} options={[{ value: '', label: 'End of file' }, ...sections]} onChange={f.setSection} />
                    </label>
                  )}
                  <button className="btn" type="submit">
                    Add key
                  </button>
                  <ErrorText>{f.error}</ErrorText>
                </form>
              </div>
            ) : (
              <textarea
                aria-label="secret value"
                value={ed.draft}
                onChange={(e) => ed.edits.setText(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                rows={Math.min(24, Math.max(6, ed.draft.split('\n').length + 1))}
                style={{ width: '100%', marginTop: 6, font: '12.5px/1.6 var(--mono)', whiteSpace: 'pre', overflowX: 'auto' }}
              />
            )}

            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn primary" onClick={ed.review}>
                Review changes
              </button>
              {ed.unchanged && (
                <button className="btn" onClick={ed.resave} title="Write the same value again as a new version, so whatever watches for new versions picks it up">
                  Save unchanged…
                </button>
              )}
              <button className="btn" onClick={ed.cancel}>
                Cancel
              </button>
              <ErrorText>{ed.error}</ErrorText>
            </div>
            <div className="muted small">
              Nothing is saved until you review the diff and press Save.{ed.unchanged && ' Save unchanged writes the same value again as a new version.'}
            </div>
          </>
        )}

        {(ed.phase === 'review' || ed.phase === 'saving') && ed.diff && (
          <div className="section">
            <h3>Review</h3>
            <div className="muted small">#{ed.loadedVersion} → a new version. Saving writes exactly this; nothing has been written yet.</div>
            {ed.unchanged && (
              <div className="warn-text" style={{ margin: '6px 0' }}>
                Nothing changed: saving writes the same value again as a new version. Anything that watches for new versions, such as a cluster's secret sync, picks it up again.
              </div>
            )}
            {ed.overlaps.length > 0 && (
              <div className="bad-text" style={{ margin: '6px 0' }}>
                Someone else also changed {ed.overlaps.join(', ')} — your value{ed.overlaps.length > 1 ? 's' : ''} will replace theirs.
              </div>
            )}
            <EnvWarnings warnings={ed.warnings} />
            <DiffView diff={ed.diff} />
            {v.confirm && <ConfirmName name={base.name} word={CONFIRM_WORD} value={v.typed.value} onChange={v.typed.set} why={v.confirm.prod ? 'This is a protected production secret.' : 'This name is protected by config.'} />}
            <div className="row">
              <button className={v.save.prod ? 'btn prod' : 'btn primary'} onClick={() => ed.save(isProtected ? base.name : undefined)} disabled={!v.save.enabled} title={v.save.readOnly ? 'read-only by config: the core refuses writes to this source' : undefined}>
                {v.save.saving ? 'Saving…' : v.save.prod ? 'Save to production' : 'Save'}
              </button>
              <button className="btn" onClick={ed.backToEdit} disabled={ed.phase === 'saving'}>
                Back to edit
              </button>
              <button className="btn" onClick={ed.cancel} disabled={ed.phase === 'saving'}>
                Cancel
              </button>
              <ErrorText>{ed.error}</ErrorText>
            </div>
            <div className="muted small">Saves to {target}.</div>
          </div>
        )}

        {ed.phase === 'conflict' && (
          <div className="section danger">
            <h3 className="bad-text">Not saved — {ed.error}</h3>
            <div>Someone saved a newer version after you loaded #{ed.loadedVersion}. Saving now would undo their change, so it was refused.</div>
            <div className="row">
              {ed.canReapply && (
                <button className="btn primary" onClick={ed.reapply}>
                  Reapply my changes to the latest
                </button>
              )}
              <button className="btn" onClick={ed.restart}>
                Start over from the latest
              </button>
              <button className="btn" onClick={ed.cancel}>
                Cancel
              </button>
            </div>
            {ed.canReapply && <div className="muted small">Reapply replays only the keys you changed onto the newest version, then shows the review again.</div>}
          </div>
        )}
      </div>
    </div>
  )
}
