import { type ReactNode, useRef } from 'react'
import { type Ref, refString } from '../../../core/api'
import { pastedSummary, type useEditor } from '../../../core/hooks/useEditor'
import { useEditorScreen } from '../../../core/hooks/useEditorScreen'
import { useKeyInput } from '../../../core/hooks/useKeyInput'
import { useValueField } from '../../../core/hooks/useValueField'
import type { Pinned } from '../../../core/hooks/usePinned'
import { CONFIRM_WORD } from '../../../core/settings'
import type { EnvTone } from '../../../core/envtone'
import type { PinMark } from '../../../core/views/editor'
import { ConfirmName } from './ConfirmName'
import { EnvBanner, EnvTag } from './EnvMarks'
import { DiffView } from './DiffView'
import { EnvWarnings } from './EnvWarnings'
import { EnvRows, OrderToggle } from './EnvRows'
import { PaneTitle } from './PaneTitle'
import { Select } from './Select'
import { KeyText } from './KeyText'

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
        {mark === 'new' && <span className="new-badge"># new</span>}
        {mark === 'changed' && <span className="changed-badge" title="differs from the saved version"># changed</span>}
      </span>
      {error && <div className="t-error small key-error"># {error}</div>}
    </>
  )
}

type Props = {
  base: Ref
  ed: ReturnType<typeof useEditor>
  /** a pinned .env secret to line keys up against and copy values from */
  pinned?: Pinned | null
  /** view tabs, shown in the title border */
  titleTabs?: ReactNode
  /** the secret's environment, for the production banner */
  tone?: EnvTone | null
}

export function Editor({ base, ed, pinned, titleTabs, tone = null }: Props) {
  const addForm = useRef<HTMLFormElement>(null)
  const v = useEditorScreen(base, ed, pinned, tone)
  const { envOrder, isProtected, readOnly, markOf, pin: vs } = v
  const f = v.addForm

  if (ed.phase === 'idle') return null
  if (ed.phase === 'loading') {
    return (
      <div className="card">
        <PaneTitle tabs={titleTabs}>edit</PaneTitle>
        <div className="muted"># decrypting the latest version…</div>
      </div>
    )
  }

  const target = refString({ ...base, version: undefined })
  const envAvailable = v.envAvailable
  // sections a new key can go into, named by their header ("Server") or "no section"
  const sections = v.sections.map((x) => ({ value: x.value, label: x.title ? `# ${x.title}` : 'no section' }))

  // how one key compares with the pinned secret: = same, ≠ differs (with a
  // one-click copy of the pinned value), + only in this secret
  const pinMark = (c: PinMark | null, line: number) => {
    if (!c) return null
    if (c.kind === 'same') return <span className="t-function" title="same as pinned">=</span>
    if (c.kind === 'onlyHere') return <span className="muted" title="not in the pinned secret">+ only here</span>
    return (
      <>
        {c.quotesOnly ? (
          <span className="muted" title={`same value, only the quotes differ (pinned: ${c.pinned})`}>
            ≈ quotes{' '}
          </span>
        ) : (
          <span className="t-keyword" title="differs from pinned">
            ≠{' '}
          </span>
        )}
        <button className="link" onClick={() => ed.edits.setLineValue(line, c.pinned)} title={`set to the pinned value`}>
          use pinned
        </button>
      </>
    )
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    f.submit()
  }

  return (
    <div className="card pane">
      <PaneTitle tabs={titleTabs} extra={tone && <EnvTag tone={tone} />}>
        edit <span className="muted">— {base.name}</span>
      </PaneTitle>
      <div className="body">
        <EnvBanner tone={tone} isProtected={isProtected} readOnly={readOnly} />
        <div className="term-ln">
          <span className="t-prompt">$</span> <span className="t-function">edit</span> <span className="t-string">{target}</span>{' '}
          <span className="muted">
            {ed.fromFile ? `# replacing #${ed.loadedVersion} with dropped file ${ed.fromFile}; review before saving` : ed.restoredFrom ? `# restoring #${ed.restoredFrom} over latest #${ed.loadedVersion}` : `# from #${ed.loadedVersion}`}
          </span>
        </div>

        {ed.phase === 'editing' && (
          <>
            <div className="row">
              <div className="tabs" role="tablist" aria-label="editor mode">
                <button role="tab" aria-selected={ed.mode === 'env'} disabled={!envAvailable} onClick={() => ed.setMode('env')}>
                  env
                </button>
                <button role="tab" aria-selected={ed.mode === 'raw'} onClick={() => ed.setMode('raw')}>
                  raw
                </button>
              </div>
              {ed.mode === 'env' && <OrderToggle />}
              <span className="muted small">
                {ed.mode === 'env'
                  ? envOrder === 'sorted'
                    ? '# shown sorted; saving keeps the file order, editing a value rewrites only its own line. paste KEY=value lines to add them; shift+enter breaks a line in a value.'
                    : '# editing a value rewrites only its own line. paste KEY=value lines to add them; shift+enter breaks a line in a value.'
                  : '# the whole value, exactly as stored.'}
              </span>
            </div>
            {vs && (
              <div className={vs.summary.kind !== 'differs' ? 't-function' : 'muted small'}>
                {vs.summary.kind === 'exact'
                  ? `✓ matches pinned ${vs.name} exactly`
                  : vs.summary.kind === 'unquoted'
                    ? `✓ matches pinned ${vs.name} apart from quoting on ${vs.summary.keys} key${vs.summary.keys === 1 ? '' : 's'} (≈)`
                    : `# vs pinned ${vs.name}: ${vs.summary.differ} differ${vs.summary.quotesOnly ? ` · ${vs.summary.quotesOnly} only by quotes` : ''} · ${vs.summary.missing} missing · ${vs.summary.extra} only here`}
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
                    <span className="t-comment small">{pastedSummary(ed.pasted)}</span>
                    <button className="link" onClick={ed.dismissPasted} aria-label="dismiss">
                      [x]
                    </button>
                  </div>
                )}
                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>key</th>
                        <th>value</th>
                        {vs && <th title={`compared with pinned ${vs.name}`}>pinned</th>}
                        <th />
                      </tr>
                    </thead>
                    <EnvRows
                      text={ed.draft}
                      order={envOrder}
                      tail={ed.addedKeys}
                      gone={ed.removedKeys.map((r) => (
                        <tr key={`gone-${r.key}`} className="env-removed">
                          <td className="t-keyword env-key">
                            <span className="key-edit">
                              <KeyText k={r.key} />
                              <span className="removed-badge" title="not in the draft: saving deletes it">
                                # removed
                              </span>
                            </span>
                          </td>
                          <td className="env-val removed-val">
                            <span className="sel">{r.value}</span>
                          </td>
                          {vs && <td />}
                          <td>
                            <button className="link" onClick={() => ed.edits.restoreKey(r.key)} aria-label={`restore ${r.key}`} title="put it back where it was">
                              restore
                            </button>
                          </td>
                        </tr>
                      ))}
                      cols={vs ? 4 : 3}
                      renderPair={(l, i) => (
                        <tr key={i} className={markOf(l.key, l.value) ? `env-${markOf(l.key, l.value)}` : undefined}>
                          <td className="t-keyword env-key">
                            <KeyInput k={l.key} rename={(key) => ed.edits.renameKey(i, key)} mark={markOf(l.key, l.value)} />
                          </td>
                          <td style={{ width: '100%' }}>
                            <ValueField label={`value of ${l.key}`} value={l.value} onChange={(v) => ed.edits.setLineValue(i, v)} />
                          </td>
                          {vs && <td style={{ whiteSpace: 'nowrap' }}>{pinMark(vs.markFor(l.key), i)}</td>}
                          <td>
                            <button className="link" onClick={() => ed.edits.removeLine(i)} aria-label={`remove ${l.key}`}>
                              remove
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
                      <span className="t-keyword">only in pinned</span>
                      <button className="link" onClick={() => ed.edits.setKeys(vs.missing)}>
                        add all {vs.missing.length}
                      </button>
                    </div>
                    <ul className="clean pin-missing">
                      {vs.missing.map((m) => (
                        <li key={m.key}>
                          <span>
                            <span className="t-keyword">{m.key}</span>
                            <span className="t-comment">=</span>
                            <span className="t-string">{m.value}</span>
                          </span>
                          <button className="link" onClick={() => ed.edits.setKeys([m])} aria-label={`add ${m.key} from pinned`}>
                            add
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <form className="row" onSubmit={add} ref={addForm}>
                  <input aria-label="new key" placeholder="NEW_KEY" value={f.key} onChange={(e) => f.setKey(e.target.value)} spellCheck={false} autoComplete="off" style={{ flex: '0 1 22ch' }} />
                  <span className="new-value">
                    <ValueField label="new value" placeholder="value" value={f.value} onChange={f.setValue} onEnter={() => addForm.current?.requestSubmit()} />
                  </span>
                  {sections.length > 0 && (
                    <label className="muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      in
                      <Select ariaLabel="section for the new key" value={f.section} options={[{ value: '', label: 'end of file' }, ...sections]} onChange={f.setSection} />
                    </label>
                  )}
                  <button type="submit">add key</button>
                  <span role="alert" className="t-error">
                    {f.error}
                  </span>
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

            <div className="row">
              <button className="primary" onClick={ed.review}>
                review changes
              </button>
              {ed.unchanged && (
                <button onClick={ed.resave} title="write the same value again as a new version, so whatever watches for new versions picks it up">
                  save unchanged…
                </button>
              )}
              <button onClick={ed.cancel}>cancel</button>
              <span role="alert" className="t-error">
                {ed.error && `error: ${ed.error}`}
              </span>
            </div>
            <div className="muted small">
              # nothing is saved until you review the diff and press save.{ed.unchanged && ' save unchanged writes the same value again as a new version.'}
            </div>
          </>
        )}

        {(ed.phase === 'review' || ed.phase === 'saving') && ed.diff && (
          <>
            <div className="t-keyword" style={{ marginTop: 6 }}>
              review
            </div>
            <div className="muted small">
              # #{ed.loadedVersion} → new version. saving writes exactly this; nothing has been written yet.
            </div>
            {ed.unchanged && (
              <div className="t-number">
                # nothing changed: saving writes the same value again as a new version. anything that watches for new versions, such as a cluster's secret sync, picks it up again.
              </div>
            )}
            {ed.overlaps.length > 0 && (
              <div className="t-error">
                warning: someone else also changed {ed.overlaps.join(', ')} — your value{ed.overlaps.length > 1 ? 's' : ''} will replace theirs.
              </div>
            )}
            <EnvWarnings warnings={ed.warnings} />
            <DiffView diff={ed.diff} />
            {v.confirm && (
              <ConfirmName name={base.name} word={CONFIRM_WORD} value={v.typed.value} onChange={v.typed.set} why={v.confirm.prod ? 'this is a protected production secret.' : 'this name is protected by config.'} />
            )}
            <div className="row">
              <button
                className={v.save.prod ? 'primary prod' : 'primary'}
                onClick={() => ed.save(isProtected ? base.name : undefined)}
                disabled={!v.save.enabled}
                title={readOnly ? 'read-only by config: the core refuses writes to this source' : undefined}
              >
                {v.save.saving ? 'saving…' : v.save.prod ? `save to production — ${target}` : `save to ${target}`}
              </button>
              <button onClick={ed.backToEdit} disabled={ed.phase === 'saving'}>
                back to edit
              </button>
              <button onClick={ed.cancel} disabled={ed.phase === 'saving'}>
                cancel
              </button>
              <span role="alert" className="t-error">
                {ed.error && `error: ${ed.error}`}
              </span>
            </div>
          </>
        )}

        {ed.phase === 'conflict' && (
          <>
            <div role="alert" className="t-error" style={{ marginTop: 6 }}>
              error: not saved — {ed.error}
            </div>
            <div className="muted">
              # someone saved a newer version after you loaded #{ed.loadedVersion}. saving now would undo their change, so it was refused.
            </div>
            <div className="row">
              {ed.canReapply && (
                <button className="primary" onClick={ed.reapply}>
                  reapply my changes to latest
                </button>
              )}
              <button onClick={ed.restart}>start over from latest</button>
              <button onClick={ed.cancel}>cancel</button>
            </div>
            {ed.canReapply && <div className="muted small"># reapply replays only the keys you changed onto the newest version, then shows the review again.</div>}
          </>
        )}
      </div>
    </div>
  )
}
