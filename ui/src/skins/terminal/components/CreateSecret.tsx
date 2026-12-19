import { type ReactNode, useEffect, useState } from 'react'
import { refString, type Secret } from '../../../core/api'
import { CONFIRM_WORD, readOnlyFor, typedConfirm, useSettings } from '../../../core/settings'
import { toneOfSecret } from '../../../core/envtone'
import { useCreate } from '../../../core/hooks/useCreate'
import { type Source, sourceId, sourceName } from '../../../core/sources'
import { ConfirmName } from './ConfirmName'
import { EnvTag } from './EnvMarks'
import { PaneTitle } from './PaneTitle'
import { EnvWarnings } from './EnvWarnings'
import { Select } from './Select'

type Props = {
  source: Source
  onCreated: (s: Secret) => void
  onCancel: () => void
  /** what the form would lose (null when empty), for the leave guard */
  onDirty?: (what: string | null) => void
  titleTabs?: ReactNode
  /** prefill from a dropped file */
  initial?: { name: string; text: string; from: string; duplicate?: boolean; kms?: { source: string; key: string } }
  /** for a duplicate: the sources it can go to (the writable ones) */
  targets?: Source[]
}

export function CreateSecret({ source: start, onCreated, onCancel, onDirty, titleTabs, initial, targets }: Props) {
  const [source, setSource] = useState(start)
  const c = useCreate(source, onCreated, initial && { ...initial, edit: initial.duplicate })
  // the source can turn read-only while the form is open
  const readOnly = readOnlyFor(useSettings(), source)
  const dirty = c.name.trim() !== '' || c.text !== ''
  useEffect(() => {
    onDirty?.(dirty ? `the new secret${c.name.trim() ? ` ${c.name.trim()}` : ''}` : null)
    return () => onDirty?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, c.name])
  const [typed, setTyped] = useState('')
  // back to edit (a new name, say) asks for confirm again
  useEffect(() => {
    if (c.phase === 'editing') setTyped('')
  }, [c.phase])
  const target = c.ref.name ? refString(c.ref) : refString({ ...c.ref, name: '<name>' })

  return (
    <div className="card pane">
      <PaneTitle tabs={titleTabs}>
        new secret <span className="muted">— {source.label || source.parent}</span>
        <EnvTag tone={c.ref.name ? toneOfSecret(c.ref.name, source.group) : null} />
      </PaneTitle>
      <div className="body">
        <div className="term-ln">
          <span className="t-prompt">$</span> <span className="t-function">create</span> <span className="t-string">{target}</span>
        </div>

        {c.phase === 'editing' ? (
          <>
            {initial && (
              <div className="muted small">
                {initial.duplicate ? `# a copy of ${initial.from}'s current value; pick where it goes and its name. nothing is saved until you review and create it` : `# from dropped file ${initial.from}; nothing is saved until you review and create it`}
              </div>
            )}
            {initial?.duplicate && targets && targets.length > 0 && (
              <label className="row">
                <span className="muted" style={{ width: '9ch' }}>
                  source
                </span>
                <Select
                  ariaLabel="duplicate to source"
                  value={sourceId(source)}
                  options={targets.map((t) => ({ value: sourceId(t), label: sourceName(t), hint: t.backend === 'sm' ? 'secret manager' : 'cloud storage' }))}
                  onChange={(v) => setSource(targets.find((t) => sourceId(t) === v) ?? source)}
                />
              </label>
            )}
            <label className="row">
              <span className="muted" style={{ width: '9ch' }}>
                name
              </span>
              <input aria-label="secret name" value={c.name} onChange={(e) => c.setName(e.target.value)} spellCheck={false} autoComplete="off" autoFocus />
            </label>
            {source.backend === 'storage' && (
              <label className="row">
                <span className="muted" style={{ width: '9ch' }}>
                  kms key
                </span>
                <input
                  aria-label="kms key"
                  value={c.kmsKey}
                  onChange={(e) => c.setKmsKey(e.target.value)}
                  placeholder="projects/…/locations/…/keyRings/…/cryptoKeys/…"
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
            )}
            {source.backend === 'storage' && !c.kmsFromConfig && (
              <div className="muted small"># tip: set kmsKey on this source in the config file to prefill this.</div>
            )}
            <textarea
              aria-label="secret value"
              value={c.text}
              onChange={(e) => c.setText(e.target.value)}
              placeholder={'value — any text, e.g. a .env file:\nKEY=value'}
              spellCheck={false}
              autoComplete="off"
              rows={Math.min(20, Math.max(6, c.text.split('\n').length + 1))}
              style={{ width: '100%', marginTop: 6, font: '12.5px/1.6 var(--mono)', whiteSpace: 'pre', overflowX: 'auto' }}
            />
            <div className="row">
              <button className="primary" onClick={c.review}>
                review
              </button>
              <button onClick={onCancel}>cancel</button>
              <span role="alert" className="t-error">
                {c.error && `error: ${c.error}`}
              </span>
            </div>
            <div className="muted small"># nothing is created until you review and press create.</div>
          </>
        ) : (
          <>
            <div className="t-keyword" style={{ marginTop: 6 }}>
              review
            </div>
            {initial && <div className="muted small">{initial.duplicate ? `# a copy of ${initial.from}` : `# from dropped file ${initial.from}`}; nothing is created until you press create</div>}
            <EnvWarnings warnings={c.warnings} />
            <div className="kv">
              <span className="label">name</span>
              <span className="str">{c.ref.name}</span>
            </div>
            {source.backend === 'storage' && (
              <div className="kv">
                <span className="label">kms key</span>
                <span className="str">{c.kmsKey.trim()}</span>
              </div>
            )}
            <div className="kv">
              <span className="label">size</span>
              <span>
                {new TextEncoder().encode(c.text).length} bytes{c.env ? ` · ${c.env.filter((l) => l.kind === 'pair').length} keys` : ''}
              </span>
            </div>
            <pre className="value">{c.text}</pre>
            {c.isProtected && <ConfirmName name={c.ref.name} word={CONFIRM_WORD} value={typed} onChange={setTyped} why="this name is protected by config." />}
            <div className="row">
              <button
                className={toneOfSecret(c.ref.name, source.group) === 'prod' ? 'primary prod' : 'primary'}
                onClick={() => c.save(c.isProtected ? c.ref.name : undefined)}
                disabled={readOnly || c.phase === 'saving' || (c.isProtected && !typedConfirm(typed))}
                title={readOnly ? 'read-only by config: the core refuses writes to this source' : undefined}
              >
                {c.phase === 'saving' ? 'creating…' : `create ${target}`}
              </button>
              <button onClick={c.backToEdit} disabled={c.phase === 'saving'}>
                back to edit
              </button>
              <button onClick={onCancel} disabled={c.phase === 'saving'}>
                cancel
              </button>
              <span role="alert" className="t-error">
                {c.error && `error: ${c.error}`}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
