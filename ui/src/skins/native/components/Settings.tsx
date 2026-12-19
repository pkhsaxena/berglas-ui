import { type ReactNode, useEffect, useState } from 'react'
import { ISSUES_URL, REPO_URL } from '../../../core/about'
import { GitHubMark } from './GitHubCorner'
import { type SettingsIdentity, type SettingsScreen, useFieldText } from '../../../core/hooks/useSettingsScreen'
import { type Block, type ChoiceKey, type ChoiceOption, type Field, type Item, isField, listText, parseList } from '../../../core/settingsModel'
import { type Source, sourceId, sourceName } from '../../../core/sources'
import { ErrorText } from './bits'
import { Select } from './Select'
import { usePasskeys } from '../../../core/hooks/usePasskeys'
import { useDiagnostics } from '../../../core/hooks/useDiagnostics'
import { ago } from '../../../core/time'

type Props = {
  s: SettingsScreen
  sources: Source[]
  choices: Record<ChoiceKey, ChoiceOption[]>
  identity: SettingsIdentity
  /** where the config is saved, and the app's version */
  configPath: string
  version: string
  /** this skin's name and its theme as it knows it, for Copy diagnostics */
  skin: string
  theme: string
}

type Typed = Extract<Field, { kind: 'number' | 'text' | 'list' }>

/** ⌘,: every setting in sections, with a search box. Safety settings are saved together from the bar at the bottom. */
export function Settings(p: Props) {
  const { s } = p
  if (!s.open) return null
  return (
    <div className="palette-backdrop settings-backdrop" data-find-ignore onMouseDown={(e) => e.target === e.currentTarget && s.close()}>
      <div className="settings" role="dialog" aria-modal="true" aria-label="settings" onKeyDown={s.onKeyDown}>
        <div className="settings-head">
          <h2>Settings</h2>
          <input
            ref={s.searchRef}
            type="search"
            aria-label="search settings"
            placeholder="Search settings…"
            value={s.query}
            onChange={(e) => s.setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Esc clears a search first; the next one closes
              if (e.key === 'Escape' && s.query) {
                e.stopPropagation()
                s.setQuery('')
              }
            }}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="btn" onClick={s.close}>
            Done
          </button>
        </div>
        <div className="settings-main">
          <nav className="settings-nav" aria-label="settings sections">
            {s.sections.map((sec) => (
              <button key={sec.id} onClick={() => document.getElementById(`settings-${sec.id}`)?.scrollIntoView({ block: 'start' })}>
                {sec.title}
              </button>
            ))}
          </nav>
          <div className="settings-body">
            {s.sections.map((sec) => (
              <section key={sec.id} id={`settings-${sec.id}`} aria-label={sec.title}>
                <h3>{sec.title}</h3>
                {sec.blurb && <div className="muted small settings-blurb">{sec.blurb}</div>}
                <div className="settings-rows">
                  {sec.items.map((it) => (
                    <ItemRow key={it.key} it={it} p={p} />
                  ))}
                </div>
              </section>
            ))}
            {s.sections.length === 0 && <div className="muted settings-empty">No settings match “{s.query}”.</div>}
          </div>
        </div>
        <SaveBar s={s} />
      </div>
    </div>
  )
}

function ItemRow({ it, p }: { it: Item; p: Props }) {
  if (isField(it)) return <FieldRow f={it} p={p} />
  return <BlockRow b={it} p={p} />
}

/** A setting's name and what it does, with its control on the right. */
function Row({ id, label, help, notes, error, children }: { id: string; label: ReactNode; help?: ReactNode; notes?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div className="set-row" data-setting={id}>
      <div className="set-text">
        <div className="set-label">{label}</div>
        {help && <div className="muted small">{help}</div>}
        {notes}
        <ErrorText>{error}</ErrorText>
      </div>
      <div className="set-control">{children}</div>
    </div>
  )
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span className="switch-knob" aria-hidden />
    </button>
  )
}

function FieldRow({ f, p }: { f: Field; p: Props }) {
  const { s } = p
  const notes = f.restart && (
    <div className={s.changed[f.key] ? 'warn-text small' : 'muted small'}>{s.changed[f.key] ? 'Saved. Restart the app for it to take effect.' : 'Takes effect after a restart.'}</div>
  )
  const help = (
    <>
      {f.help}
      {f.kind === 'number' && f.zero && ` 0 means ${f.zero}.`}
      {f.kind === 'text' && f.empty && ` Empty means ${f.empty}.`}
    </>
  )
  return (
    <Row id={f.key} label={f.label} help={help} notes={notes} error={s.errors[f.key]}>
      {f.kind === 'toggle' ? (
        <Switch on={s.value(f.key) as boolean} label={f.label} onChange={(on) => s.set(f.key, on as never)} />
      ) : f.kind === 'choice' ? (
        <Select
          ariaLabel={f.label}
          value={String(s.value(f.key))}
          options={p.choices[f.key as ChoiceKey]}
          onChange={(v) => s.set(f.key, (f.key === 'zoom' ? Number(v) : v) as never)}
        />
      ) : (
        <TypedField f={f} s={s} />
      )}
    </Row>
  )
}

/** A number, text or list setting. A safety one goes into the draft as typed; an ordinary one is saved on Enter or when focus leaves. */
function TypedField({ f, s }: { f: Typed; s: SettingsScreen }) {
  const t = useFieldText(s.textOf(f, s.value(f.key)), s.rev)
  const [own, setOwn] = useState('')
  useEffect(() => setOwn(''), [s.rev])
  const error = f.safety ? s.invalid[f.key] : own
  const commit = () => {
    const err = s.commit(f.key, t.text)
    setOwn(err)
    return !err
  }
  return (
    <span className="set-typed">
      <span className="row">
        <input
          aria-label={f.label}
          className={f.kind === 'number' ? 'set-number' : 'set-wide'}
          inputMode={f.kind === 'number' ? 'numeric' : undefined}
          value={t.text}
          placeholder={f.kind === 'number' ? undefined : f.placeholder}
          aria-invalid={!!error}
          onFocus={t.onFocus}
          onChange={(e) => {
            t.setText(e.target.value)
            setOwn(s.type(f.key, e.target.value))
          }}
          onBlur={() => t.onBlur(commit())}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          spellCheck={false}
          autoComplete="off"
        />
        {f.kind === 'number' && <span className="muted">{f.unit}</span>}
      </span>
      <ErrorText>{error}</ErrorText>
    </span>
  )
}

/** A text box saved on Enter or when focus leaves it. */
function CommitText({ label, value, rev, placeholder, onCommit }: { label: string; value: string; rev: number; placeholder?: string; onCommit: (text: string) => void }) {
  const t = useFieldText(value, rev)
  return (
    <input
      aria-label={label}
      className="set-wide"
      value={t.text}
      placeholder={placeholder}
      onFocus={t.onFocus}
      onChange={(e) => t.setText(e.target.value)}
      onBlur={() => {
        onCommit(t.text)
        t.onBlur(true)
      }}
      onKeyDown={(e) => e.key === 'Enter' && onCommit(t.text)}
      spellCheck={false}
      autoComplete="off"
    />
  )
}

function BlockRow({ b, p }: { b: Block; p: Props }) {
  const { s } = p
  if (b.key === 'about')
    return (
      <>
        <Row id="configFile" label="Config file" help="Every setting here is saved in this file. Edits made to it by hand are read when the app starts.">
          <span className="mono small set-path">{p.configPath}</span>
        </Row>
        <Row id="sourceCode" label="Source code" help="Open source on GitHub: read the code and follow releases.">
          <a className="about-link" href={REPO_URL} target="_blank" rel="noopener noreferrer">
            <GitHubMark />
            {REPO_URL.replace('https://github.com/', '')}
          </a>
        </Row>
        <Row id="reportIssue" label="Report an issue" help="Found a bug or missing something? Tell us on GitHub.">
          <a className="about-link" href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
            Open an issue
          </a>
        </Row>
        <Row id="version" label="Version">
          <span className="mono small">{p.version}</span>
        </Row>
        <DiagnosticsRow skin={p.skin} theme={p.theme} />
      </>
    )
  if (b.key === 'identity') return <IdentityBlock b={b} p={p} />
  if (b.key === 'passkeys') return <PasskeysBlock />
  if (p.sources.length === 0) return <Row id={b.key} label={b.label} help="No sources yet. Add one in the sources pane.">{null}</Row>
  if (b.key === 'sourceSafety')
    return (
      <>
        {p.sources.map((src) => {
          const v = s.sourceSafety(src)
          const name = sourceName(src)
          return (
            <Row key={sourceId(src)} id={`sourceSafety ${sourceId(src)}`} label={<SourceName src={src} />} help="Read-only refuses every write to this source. Its protected names add to the list above.">
              <span className="set-stack">
                <label className="row">
                  <span className="muted">Read-only</span>
                  <Switch on={v.readOnly} label={`${name} read-only`} onChange={(on) => s.setSourceSafety(src, { readOnly: on })} />
                </label>
                <SourceProtect s={s} src={src} protect={v.protect} />
              </span>
            </Row>
          )
        })}
      </>
    )
  return (
    <>
      {p.sources.map((src) => {
        const name = sourceName(src)
        return (
          <Row
            key={sourceId(src)}
            id={`source ${sourceId(src)}`}
            label={<SourceName src={src} />}
            help={src.backend === 'storage' ? 'Storage bucket (berglas://)' : 'Secret Manager project (sm://)'}
            error={s.errors[`source ${sourceId(src)}`]}
          >
            <span className="set-stack">
              <label className="row">
                <span className="muted">Label</span>
                <CommitText label={`${name} label`} value={src.label ?? ''} rev={s.rev} placeholder={src.parent} onCommit={(label) => s.setSourceDetail(src, { label })} />
              </label>
              {src.backend === 'storage' && (
                <label className="row" title="the default KMS key for new secrets in this bucket">
                  <span className="muted">KMS key</span>
                  <CommitText label={`${name} kms key`} value={src.kmsKey ?? ''} rev={s.rev} placeholder="projects/…/cryptoKeys/…" onCommit={(kmsKey) => s.setSourceDetail(src, { kmsKey })} />
                </label>
              )}
              <label className="row" title="a name pattern that groups the list by its first placeholder">
                <span className="muted">Group</span>
                <CommitText label={`${name} group`} value={src.group ?? ''} rev={s.rev} placeholder="{service}-{env}-env" onCommit={(group) => s.setSourceDetail(src, { group })} />
              </label>
              <label className="row" title="the source that opens when the app starts">
                <span className="muted">Opens at start</span>
                <Switch on={!!src.default} label={`${name} opens at start`} onChange={(on) => s.setSourceDetail(src, { default: on })} />
              </label>
            </span>
          </Row>
        )
      })}
    </>
  )
}

const SourceName = ({ src }: { src: Source }) => (
  <>
    {sourceName(src)}
    {src.label && <span className="muted mono small"> {src.parent}</span>}
  </>
)

/** A source's extra protected names; into the draft as typed. */
function SourceProtect({ s, src, protect }: { s: SettingsScreen; src: Source; protect: string[] }) {
  const t = useFieldText(listText(protect), s.rev)
  return (
    <label className="row">
      <span className="muted">Protected names</span>
      <input
        aria-label={`${sourceName(src)} protected names`}
        className="set-wide"
        value={t.text}
        placeholder="*-prod-*"
        onFocus={t.onFocus}
        onChange={(e) => {
          t.setText(e.target.value)
          s.setSourceSafety(src, { protect: parseList(e.target.value) })
        }}
        onBlur={() => t.onBlur(true)}
        spellCheck={false}
        autoComplete="off"
      />
    </label>
  )
}

function IdentityBlock({ b, p }: { b: Block; p: Props }) {
  const id = p.identity
  const [sa, setSa] = useState(id.serviceAccount)
  const [quota, setQuota] = useState(id.quotaProject)
  useEffect(() => {
    setSa(id.serviceAccount)
    setQuota(id.quotaProject)
  }, [id.serviceAccount, id.quotaProject])
  const edited = sa.trim() !== id.serviceAccount || quota.trim() !== id.quotaProject
  return (
    <>
      {id.options.length > 1 && (
        <Row id="identity" label={b.label} help={b.help}>
          <Select
            ariaLabel="settings act as"
            value={id.current}
            disabled={id.switching}
            options={id.options.map((o) => ({ value: o.key, label: o.label, hint: o.serviceAccount || undefined }))}
            onChange={(key) => {
              const o = id.options.find((x) => x.key === key)
              if (o) id.apply(o.serviceAccount, o.quotaProject)
            }}
          />
        </Row>
      )}
      <Row
        id="credentials"
        label="Service account and quota project"
        help="Make every call as this service account (empty: your own gcloud login), and bill API quota to this project. Switching reloads the lists and closes the open secret. The list of “act as” choices is edited in the config file (credentials.choices)."
        error={id.error}
      >
        <span className="set-stack">
          <label className="row">
            <span className="muted">Service account</span>
            <input aria-label="impersonate service account" className="set-wide" value={sa} placeholder="name@project.iam.gserviceaccount.com" onChange={(e) => setSa(e.target.value)} spellCheck={false} autoComplete="off" />
          </label>
          <label className="row">
            <span className="muted">Quota project</span>
            <input aria-label="quota project" className="set-wide" value={quota} placeholder="project id" onChange={(e) => setQuota(e.target.value)} spellCheck={false} autoComplete="off" />
          </label>
          <span className="row">
            <button className="btn" disabled={!edited || id.switching} onClick={() => id.apply(sa.trim(), quota.trim())}>
              {id.switching ? 'Switching…' : 'Switch identity'}
            </button>
          </span>
        </span>
      </Row>
    </>
  )
}

/** The pending safety changes: listed, then saved together after one confirmation. */
function SaveBar({ s }: { s: SettingsScreen }) {
  if (!s.dirty && !s.hasInvalid && !s.saveError && s.stage === 'edit') return null
  const n = s.changes.length
  const count = n === 1 ? '1 safety change' : `${n} safety changes`
  return (
    <div className="settings-save" role="region" aria-label="unsaved safety changes">
      <div className="settings-save-text">
        <div className="strong">
          {s.stage === 'confirm' ? `Save ${count}?` : s.stage === 'leaving' ? (n ? `Discard ${count}?` : 'Discard what you typed?') : n ? `${count} not saved yet` : 'Nothing to save yet'}
        </div>
        {n > 0 && (
          <ul className="settings-changes">
            {s.changes.map((c) => (
              <li key={c.id}>
                <span className="set-change-label">{c.label}</span>: <span className="muted">{c.from}</span> → <span className="strong">{c.to}</span>
              </li>
            ))}
          </ul>
        )}
        {s.hasInvalid && <div className="warn-text small">Fix the fields marked above before saving.</div>}
        <ErrorText>{s.saveError}</ErrorText>
      </div>
      <div className="settings-save-actions">
        {s.stage === 'confirm' ? (
          <>
            <button className="btn primary" onClick={() => void s.confirmSave()} disabled={s.saving}>
              {s.saving ? 'Saving…' : 'Confirm'}
            </button>
            <button className="btn" onClick={s.back} disabled={s.saving}>
              Back
            </button>
          </>
        ) : s.stage === 'leaving' ? (
          <>
            <button className="btn danger" onClick={s.discardAndClose}>
              Discard and close
            </button>
            <button className="btn" onClick={s.back}>
              Keep editing
            </button>
          </>
        ) : (
          <>
            <button className="btn primary" onClick={s.requestSave} disabled={!s.dirty || s.hasInvalid}>
              Save safety settings…
            </button>
            <button className="btn" onClick={s.discard}>
              Discard
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** Settings → About → Diagnostics: a bug report's facts, without names. */
function DiagnosticsRow({ skin, theme }: { skin: string; theme: string }) {
  const d = useDiagnostics(skin, theme)
  return (
    <Row id="diagnostics" label="Diagnostics" help="For a bug report: the version, system, and counts of your sources and settings. It names no bucket, project, secret or account." notes={d.note && <div className="muted small">{d.note}</div>} error={d.error}>
      <button className="btn" onClick={d.copy} disabled={!d.ready}>
        Copy diagnostics
      </button>
    </Row>
  )
}

/** Settings → Browser version → Passkeys: what signs in to the browser version. */
function PasskeysBlock() {
  const k = usePasskeys()
  if (!k.auth) return <Row id="passkeys" label="Passkeys" error={k.error}>{null}</Row>
  if (!k.auth.passkeys)
    return (
      <Row id="passkeys" label="Passkeys" help="Off: this core signs browsers in with the link it prints at each launch. Start it without -passkeys=false (and not as a throwaway demo) to sign in with a passkey.">
        {null}
      </Row>
    )
  return (
    <>
      {k.list.map((pk) => (
        <Row
          key={pk.id}
          id={`passkey ${pk.id}`}
          label={pk.name}
          help={`Added ${ago(pk.created)}${pk.lastUsed ? `, last used ${ago(pk.lastUsed)}` : ''}.${pk.synced ? ' Syncs to your other devices.' : ' Kept on one device.'}`}
        >
          {k.removing === pk.id ? (
            <span className="row">
              <span className="warn-text small">{k.list.length === 1 ? 'The only passkey: the core will refuse.' : 'Browsers it signed in are signed out.'}</span>
              <button className="btn danger" onClick={() => void k.confirmRemove()} disabled={k.busy}>
                Remove
              </button>
              <button className="btn" onClick={k.cancelRemove} disabled={k.busy}>
                Cancel
              </button>
            </span>
          ) : (
            <button className="btn" onClick={() => k.askRemove(pk.id)} disabled={k.busy} aria-label={`remove passkey ${pk.name}`}>
              Remove…
            </button>
          )}
        </Row>
      ))}
      <Row id="addPasskey" label="Add a passkey" help="For another browser or device. Add it here while signed in; in the prompt, pick where to keep it (this browser, your phone, a security key)." error={k.error}>
        <span className="row">
          <input type="text" value={k.name} maxLength={64} onChange={(e) => k.setName(e.target.value)} aria-label="new passkey name" />
          <button className="btn" onClick={() => void k.add()} disabled={k.busy || !k.name.trim()}>
            Add
          </button>
        </span>
      </Row>
      <Row id="passkeyFile" label="Passkey file" help="The passkeys' public halves. Nothing in it signs anyone in. Lost every passkey? Delete it and restart the core for a new setup link.">
        <span className="mono small set-path">{k.file}</span>
      </Row>
      <Row id="signOut" label="Sign out" help="Sign this browser out. Signing in again asks for a passkey.">
        <button className="btn" onClick={() => void k.signOut()} disabled={k.busy}>
          Sign out
        </button>
      </Row>
    </>
  )
}
