import { useEffect, useMemo, useRef, useState } from 'react'
import { onAuditError, type Ref } from '../../core/api'
import { copySecret } from '../../core/clipboard'
import { useEnvRowsCopy } from '../../core/hooks/useEnvRowsCopy'
import { useApp } from '../../core/hooks/useApp'
import { useDrift } from '../../core/hooks/useDrift'
import { usePalette } from '../../core/hooks/usePalette'
import { useSettingsScreen } from '../../core/hooks/useSettingsScreen'
import { useSetup } from '../../core/hooks/useSetup'
import { useLeaveGuard } from '../../core/hooks/useLeaveGuard'
import { useShortcuts } from '../../core/hooks/useShortcuts'
import { claim, overlayOpen, useOverlay } from '../../core/overlays'
import { choiceOptions } from '../../core/settingsModel'
import { useLock } from '../../core/hooks/useLock'
import { useWatch } from '../../core/hooks/useWatch'
import { type LinkTarget, onOpenLink } from '../../core/commands'
import { requestRefresh } from '../../core/refresh'
import { linkFor } from '../../core/deeplink'
import { type DroppedFile, useFileDrop } from '../../core/hooks/useFileDrop'
import { useDropPicker } from '../../core/hooks/useDropPicker'
import { useSidebar } from '../../core/hooks/useSidebar'
import { modKey } from '../../core/shortcuts'
import { nameProblem } from '../../core/hooks/useCreate'
import { pinnedId, usePinned } from '../../core/hooks/usePinned'
import { useSecretList } from '../../core/hooks/useSecretList'
import { duplicateDraft, duplicateTargets } from '../../core/duplicate'
import { identityOptions } from '../../core/identity'
import { hasRef } from '../../core/refs'
import type { SecretRef } from '../../core/api'
import { matrixOf } from '../../core/overview'
import { paletteActions, paletteItems, type PaletteView } from '../../core/palette'
import { readOnlyFor } from '../../core/settings'
import { runCommand } from '../../core/commands'
import { SettingsActionsContext, SettingsContext } from '../../core/settings'
import { sourceId, sourceName } from '../../core/sources'
import { type TimeZone, zoneName } from '../../core/time'
import { CreateSecret } from './components/CreateSecret'
import { Credit } from './components/Credit'
import { SignIn } from './components/SignIn'
import { DriftPane } from './components/Drift'
import { type MatrixSort, MatrixPane, OverviewPane } from './components/Overview'
import { PinnedPane } from './components/PinnedPane'
import { SecretDetail } from './components/SecretDetail'
import { SecretList } from './components/SecretList'
import { Settings } from './components/Settings'
import { GitHubCorner } from './components/GitHubCorner'
import { Sources } from './components/Sources'
import { stepZoom, ZOOM_STEPS } from '../../core/zoom'
import { useFind } from '../../core/hooks/useFind'
import { useLayoutWidth } from '../../core/hooks/useLayoutWidth'
import { SKINS, skinFor } from '../registry'
import { FindBar } from './components/FindBar'
import { Palette } from './components/Palette'
import { QuickList } from './components/QuickList'
import { LinkDialog } from './components/LinkDialog'
import { LockScreen } from './components/LockScreen'
import { Setup } from './components/Setup'
import { LeaveDialog } from './components/LeaveDialog'
import { ShortcutSheet } from './components/ShortcutSheet'
import { FileDrop } from './components/FileDrop'
import { applyTheme, knownTheme, PRESETS } from './theme'
import { Select } from './components/Select'

// the system zone's name for the time switch, e.g. "ist"
const LOCAL_ZONE = zoneName(new Date())

export default function App() {
  const app = useApp()
  const find = useFind()
  useLayoutWidth({ narrow: 820, wide: 1900 }, app.zoom)
  const { session, active } = app
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  // the open secret's editor is up: leaving its view would drop the draft
  const [editing, setEditing] = useState(false)
  // bumped after a create or delete so the list reloads
  const [listRev, setListRev] = useState(0)
  const [toast, setToast] = useState('')
  // unsaved edits: every way of moving elsewhere asks before dropping them
  const leave = useLeaveGuard()
  // a skin switch saves and reloads: ask first, and don't let the browser ask again
  const setSkin = (name: string) => leave.guard(() => app.setSkin(name, leave.release))
  // ?: the keyboard shortcut list
  const shortcuts = useShortcuts()
  const [errorLine, setErrorLine] = useState('')

  useEffect(() => onAuditError(setErrorLine), [])
  const filterRef = useRef<HTMLInputElement>(null)
  const theme = knownTheme(app.theme)
  const { setEnvOrder } = app
  const sidebar = useSidebar(app.sidebarCollapsed, app.setSidebarCollapsed)
  const sidebarRef = useRef(sidebar)
  sidebarRef.current = sidebar
  const actions = useMemo(() => ({ setEnvOrder }), [setEnvOrder])

  useEffect(() => applyTheme(theme), [theme])

  // `/` focuses the filter unless the user is typing somewhere (showing the side bar first if it is hidden)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
      // not from behind a dialog, nor while locked
      if (overlayOpen()) return
      if (e.key === '/' && filterRef.current) {
        e.preventDefault()
        if (sidebarRef.current.collapsed) {
          sidebarRef.current.show()
          window.setTimeout(() => filterRef.current?.focus(), 0)
        } else filterRef.current.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 1600)
    return () => window.clearTimeout(t)
  }, [toast])

  const ids = identityOptions(app.identity)
  // whichever secret ends up open goes to the front of the recent list
  useEffect(() => {
    if (active && selected) app.noteRecent({ backend: active.backend, parent: active.parent, name: selected })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.backend, active?.parent, selected])
  // watched secrets: what changed since you last opened them
  const watch = useWatch(app.watch, session.kind === 'ready')
  useEffect(() => {
    if (active && selected) watch.ack({ backend: active.backend, parent: active.parent, name: selected })
  }, [active, selected, watch.ack, watch.changes])
  const changeCount = watch.changes.length
  const lastCount = useRef(0)
  useEffect(() => {
    if (changeCount > lastCount.current) setToast(changeCount === 1 ? `${watch.changes[0].name} changed` : `${changeCount} watched secrets changed`)
    lastCount.current = changeCount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeCount])

  // berglas-ui:// links: open the secret; a source you haven't added is asked about first
  const [linkAsk, setLinkAsk] = useState<LinkTarget | null>(null)
  const openRefRef = useRef<(r: SecretRef) => void>(() => {})
  useEffect(
    () =>
      onOpenLink((t) => {
        if (app.sources.some((x) => x.backend === t.backend && x.parent === t.parent)) openRefRef.current(t)
        else if (claim('link')) setLinkAsk(t)
      }),
    [app.sources],
  )
  useOverlay('link', 'panel', !!linkAsk, { close: () => setLinkAsk(null) })

  /** Opens a favourite or recent secret, switching source when it lives elsewhere. */
  const openRef = (r: SecretRef) => {
    const src = app.sources.find((x) => x.backend === r.backend && x.parent === r.parent)
    if (!src) return
    leave.guard(() => {
      if (!active || sourceId(active) !== sourceId(src)) app.setActive(src)
      select(r.name)
    })
  }
  openRefRef.current = openRef
  const lockState = useLock(session.kind === 'ready' ? app.settings.lockAfterMinutes : 0, session.kind === 'ready')
  // ⌘,: the settings screen; there is a config to show once the core has answered
  const settingsScreen = useSettingsScreen({
    enabled: session.kind === 'ready' || session.kind === 'no-credentials',
    settings: app.settings,
    sources: app.sources,
    skin: skinFor(app.skin).name,
    theme,
    zoom: app.zoom,
    recentCollapsed: app.recentCollapsed,
    sidebarCollapsed: app.sidebarCollapsed,
    setSkin,
    setTheme: app.setTheme,
    setZoom: app.setZoom,
    setTimeZone: app.setTimeZone,
    setEnvOrder: app.setEnvOrder,
    setRecentCollapsed: app.setRecentCollapsed,
    setSidebarCollapsed: app.setSidebarCollapsed,
    saveSettings: app.saveSettings,
    onToast: setToast,
  })
  const settingsChoices = choiceOptions({ skins: SKINS, themes: PRESETS.map((p) => p.name), zoomSteps: ZOOM_STEPS, zoom: app.zoom, localZone: LOCAL_ZONE })
  // this skin writes its own words in lower case; theme names keep theirs
  for (const k of ['timeZone', 'envOrder'] as const) settingsChoices[k] = settingsChoices[k].map((o) => ({ ...o, label: o.label.toLowerCase() }))
  // a fresh install (no sources) opens the setup guide; ⌘K and the sources pane open it later
  const setup = useSetup({
    enabled: session.kind === 'ready',
    sources: app.sources,
    settings: app.settings,
    saveSettings: app.saveSettings,
    demo: app.demo,
    onDone: (src) =>
      leave.guard(() => {
        app.setActive(src)
        setSelected(null)
        setCreating(false)
        setView('secret')
      }),
  })
  // a new identity may see other secrets: reload the list and close the open one
  useEffect(() => {
    if (app.identityRev === 0) return
    setSelected(null)
    setCreating(false)
  }, [app.identityRev])
  const list = useSecretList(active, session.kind === 'ready', listRev, app.identityRev)
  const { pinned, pin, unpin, setPinnedValue, clearPinnedValue } = usePinned()
  useEnvRowsCopy(app.settings.clipboardClearSeconds, setToast)
  const copyText = async (text: string) => {
    try {
      await copySecret(text, app.settings.clipboardClearSeconds, setToast)
      setToast(app.settings.clipboardClearSeconds > 0 ? `copied · clears in ${app.settings.clipboardClearSeconds}s` : 'copied')
    } catch (e) {
      setErrorLine(`couldn't copy — ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  // which view the right column shows at normal width; zoomed out, the
  // overview and matrix have their own column and this stays on 'secret'
  const [view, setView] = useState<'secret' | 'versions' | 'overview' | 'matrix' | 'drift'>('secret')
  // the matrix's row order, kept while switching views so it does not reset
  const [matrixSort, setMatrixSort] = useState<MatrixSort>(null)
  // with no secret open there are no versions to show
  const shownView = view === 'versions' && !selected ? 'secret' : view
  const select = (name: string) => {
    // the secret already open: nothing is left behind; check it for new versions
    if (name === selected && !creating) {
      requestRefresh(true)
      return setView('secret')
    }
    leave.guard(() => {
      setCreating(false)
      setSelected(name)
      setView('secret')
    })
  }

  const matrix = useMemo(() => (active && list.secrets ? matrixOf(list.secrets, active.group) : null), [active, list.secrets])
  const drift = useDrift(active, matrix)
  // a matrix row's name opens the drift view for that service and compares it
  const openDrift = (service: string) =>
    leave.guard(() => {
      setCreating(false)
      setView('drift')
      void drift.run(service)
    })

  // a file dropped onto the window becomes a draft: any secret's new value, or a new secret
  const drop = useFileDrop(session.kind === 'ready' && !!active)
  const [dropEdit, setDropEdit] = useState<DroppedFile | null>(null)
  const [createInitial, setCreateInitial] = useState<{ id: number; name: string; text: string; from: string; duplicate?: boolean; kms?: { source: string; key: string } } | null>(null)
  // duplicate: the open secret's current value starts a new secret in any writable source
  const dupTargets = duplicateTargets(app.sources, app.settings)
  const duplicate = (ref: Ref) =>
    leave.guard(() =>
      duplicateDraft(ref).then(
        (d) => {
          setCreateInitial({ id: Date.now(), ...d })
          setSelected(null)
          setCreating(true)
          setView('secret')
        },
        (e: unknown) => setErrorLine(`couldn't duplicate ${ref.name} — ${e instanceof Error ? e.message : String(e)}`),
      ),
    )
  const writable = !!active && !readOnlyFor(app.settings, active)
  const secretNames = useMemo(() => (list.secrets ?? []).map((s) => s.name), [list.secrets])
  // after a drop: search the open source for the secret to replace, or name a new one; either opens on its review screen
  const picker = useDropPicker({
    dropped: drop.dropped,
    names: secretNames,
    open: creating ? null : selected,
    writable,
    nameProblem: (n) => (active ? nameProblem(active.backend, n) : ''),
    onCancel: drop.clear,
    onChoose: (c, f) => {
      drop.clear()
      leave.guard(() => {
        if (c.kind === 'replace') {
          setCreating(false)
          setSelected(c.name)
          setDropEdit(f)
        } else {
          setCreateInitial({ id: f.id, name: c.name, text: f.text, from: f.name })
          setSelected(null)
          setCreating(true)
        }
        setView('secret')
      })
    },
  })

  // ⌘K: the open source's secrets (and cached ones of other sources), sources and actions
  const openSource = (s: (typeof app.sources)[number]) =>
    leave.guard(() => {
      if (!active || sourceId(active) !== sourceId(s)) app.setActive(s)
      setSelected(null)
      setCreating(false)
      setView('secret')
    })
  const palette = usePalette(() =>
    paletteItems({
      sources: app.sources,
      active,
      secrets: list.secrets ?? null,
      favorites: app.favorites,
      recent: app.recent,
      openSecret: (src, name) =>
        leave.guard(() => {
          if (!active || sourceId(active) !== sourceId(src)) app.setActive(src)
          select(name)
        }),
      setActive: openSource,
      actions: paletteActions({
        newSecret:
          active && !readOnlyFor(app.settings, active)
            ? () =>
                leave.guard(() => {
                  setSelected(null)
                  setCreateInitial(null)
                  setCreating(true)
                  setView('secret')
                })
            : undefined,
        refresh: active ? () => void list.refresh() : undefined,
        duplicate: active && selected && !creating && dupTargets.length ? () => duplicate({ backend: active.backend, parent: active.parent, name: selected }) : undefined,
        views: active ? (['overview', ...(matrix ? ['matrix'] : []), ...(drift.services.length ? ['drift'] : [])] as PaletteView[]) : [],
        showView: (v) =>
          leave.guard(() => {
            setCreating(false)
            setView(v)
          }),
        driftServices: drift.services,
        openDrift,
        find: () => runCommand('find'),
        zoom: (d) => app.setZoom(d === 0 ? 100 : stepZoom(app.zoom, d)),
        themes: PRESETS.map((p) => p.name),
        theme,
        skin: skinFor(app.skin).name,
        timeZone: app.settings.timeZone,
        setTheme: app.setTheme,
        skins: SKINS,
        setSkin,
        setTimeZone: app.setTimeZone,
        identities: ids.options.length > 1 ? ids.options.filter((o) => o.key !== ids.current) : [],
        setIdentity: (o) => leave.guard(() => void app.setIdentity(o.serviceAccount, o.quotaProject)),
        lock: lockState.lock,
        unlockWith: lockState.unlockWith,
        settings: settingsScreen.show,
        setup: setup.show,
        shortcuts: shortcuts.show,
        sidebar: { collapsed: sidebar.collapsed, toggle: sidebar.toggle },
        checkWatched: app.watch.length ? () => void watch.checkNow() : undefined,
      }),
    }),
  )

  // the view tabs, set into the title of the right column's top pane (normal width only)
  // while a secret is being edited or created, the other views wait: switching would drop the draft
  const drafting = editing || creating
  const titleTabs = active && (
    <span className="tabs pane-tabs" role="tablist" aria-label="right column">
      <button role="tab" className="tab-secret" aria-selected={shownView === 'secret'} onClick={() => setView('secret')} title={selected ?? undefined}>
        {creating ? 'new secret' : (selected ?? 'secret')}
      </button>
      {selected && !creating && (
        <button role="tab" aria-selected={shownView === 'versions'} onClick={() => setView('versions')} disabled={drafting} title={drafting ? 'finish or cancel the edit first' : undefined}>
          versions
        </button>
      )}
      <button role="tab" aria-selected={shownView === 'overview'} onClick={() => setView('overview')} disabled={drafting} title={drafting ? 'finish or cancel the edit first' : undefined}>
        overview
      </button>
      {matrix && (
        <button role="tab" aria-selected={shownView === 'matrix'} onClick={() => setView('matrix')} disabled={drafting} title={drafting ? 'finish or cancel the edit first' : undefined}>
          matrix
        </button>
      )}
      {drift.services.length > 0 && (
        <button role="tab" aria-selected={shownView === 'drift'} onClick={() => setView('drift')} disabled={drafting} title={drafting ? 'finish or cancel the edit first' : undefined}>
          drift
        </button>
      )}
    </span>
  )

  // zoomed out, while a pin is compared with another open secret, the side
  // column hides and the versions column offers the overview and matrix
  const [wideView, setWideView] = useState<'versions' | 'overview' | 'matrix'>('versions')
  const wideTabs = active && (
    <span className="tabs pane-tabs" role="tablist" aria-label="versions column">
      <button role="tab" aria-selected={wideView === 'versions'} onClick={() => setWideView('versions')}>
        versions
      </button>
      <button role="tab" aria-selected={wideView === 'overview'} onClick={() => setWideView('overview')}>
        overview
      </button>
      {matrix && (
        <button role="tab" aria-selected={wideView === 'matrix'} onClick={() => setWideView('matrix')}>
          matrix
        </button>
      )}
    </span>
  )

  const base: Ref | null = useMemo(
    () => (active && selected ? { backend: active.backend, parent: active.parent, name: selected } : null),
    [active, selected],
  )

  const comparingPin =
    !!pinned && !!base && !(pinned.ref.backend === base.backend && pinned.ref.parent === base.parent && pinned.ref.name === base.name)
  // while the pinned secret is itself the open one, its own pane shows it: no second pane for the same secret
  const pinShown = !!pinned && (!base || comparingPin)
  const wideAlt =
    comparingPin && active && wideView === 'overview' ? (
      <OverviewPane source={active} list={list} onSelect={select} wideTabs={wideTabs} />
    ) : comparingPin && active && wideView === 'matrix' && matrix ? (
      <MatrixPane source={active} matrix={matrix} selected={selected} onSelect={select} sort={matrixSort} onSort={setMatrixSort} onDrift={openDrift} wideTabs={wideTabs} />
    ) : null

  return (
    <>
      <header className="top">
        {session.kind === 'ready' && (
          <button className="side-toggle" onClick={sidebar.toggle} aria-label={sidebar.collapsed ? 'show side bar' : 'hide side bar'} aria-pressed={!sidebar.collapsed} title={`${sidebar.collapsed ? 'show' : 'hide'} the side bar (${modKey()}B)`}>
            {sidebar.collapsed ? '[»]' : '[«]'}
          </button>
        )}
        <span className="app">berglas-ui</span>
        {session.kind === 'ready' &&
          (session.status.demo ? (
            <span className="t-keyword small">demo · made-up secrets in memory · nothing reaches google cloud</span>
          ) : (
            <span className="muted small">
              {session.status.account || 'unknown account'}
              {session.status.project && ` · ${session.status.project}`}
              {session.status.quotaProject && ` · quota: ${session.status.quotaProject}`}
            </span>
          ))}
        {session.kind === 'ready' && ids.options.length > 1 && (
          <span className="act-as" title="the identity berglas-ui uses for every call; your gcloud login stays the same">
            <span className="muted small">act as</span>
            <Select
              ariaLabel="act as"
              value={ids.current}
              disabled={app.switching}
              options={ids.options.map((o) => ({ value: o.key, label: o.label, hint: o.serviceAccount || undefined }))}
              onChange={(key) => {
                const o = ids.options.find((x) => x.key === key)
                if (o) leave.guard(() => void app.setIdentity(o.serviceAccount, o.quotaProject))
              }}
            />
          </span>
        )}
        <span className="spacer" />
        {session.kind === 'ready' && (
          <label>
            time
            <Select
              ariaLabel="time"
              value={app.settings.timeZone}
              options={[
                { value: 'local', label: `local (${LOCAL_ZONE})` },
                { value: 'utc', label: 'utc' },
              ]}
              onChange={(v) => app.setTimeZone(v as TimeZone)}
            />
          </label>
        )}
        <label title="zoom out to give the layout more room (zoomed out far enough, panes sit side by side)">
          zoom
          <Select
            ariaLabel="zoom"
            value={String(app.zoom)}
            options={(ZOOM_STEPS.includes(app.zoom) ? ZOOM_STEPS : [...ZOOM_STEPS, app.zoom].sort((a, b) => a - b)).map((z) => ({ value: String(z), label: `${z}%` }))}
            onChange={(v) => app.setZoom(Number(v))}
          />
        </label>
        <label>
          theme
          <Select ariaLabel="theme" value={theme} options={PRESETS.map((p) => ({ value: p.name, label: p.name }))} onChange={app.setTheme} />
        </label>
        {SKINS.length > 1 && (
          <label>
            skin
            <Select ariaLabel="skin" value={skinFor(app.skin).name} options={SKINS.map((s) => ({ value: s.name, label: s.label }))} onChange={setSkin} />
          </label>
        )}
        {(session.kind === 'ready' || session.kind === 'no-credentials') && (
          <button onClick={settingsScreen.show} title="every setting, with search (⌘,)">
            settings
          </button>
        )}
        <GitHubCorner />
      </header>

      <SettingsContext.Provider value={app.settings}>
        <SettingsActionsContext.Provider value={actions}>
          <main>
            {errorLine && (
              <div role="alert" className="row" style={{ marginTop: 8 }}>
                <span className="t-error">error: {errorLine}</span>
                <button onClick={() => setErrorLine('')}>dismiss</button>
              </div>
            )}
            {session.kind === 'loading' && (
              <div className="term-ln" style={{ marginTop: 12 }}>
                <span className="t-prompt">$</span> <span className="t-function">gcloud</span> <span className="t-string">auth check</span>
                <div className="muted"># checking application default credentials…</div>
              </div>
            )}

            {session.kind === 'unauthorized' && <SignIn auth={session.auth} {...app.signIn} />}

            {session.kind === 'offline' && (
              <div style={{ marginTop: 12 }}>
                <div className="t-error">error: {session.message}</div>
                <div className="row">
                  <button onClick={app.retry}>retry</button>
                </div>
              </div>
            )}

            {session.kind === 'no-credentials' && (
              <div style={{ marginTop: 12 }}>
                <div className="t-error">error: no usable google credentials — {session.status.error}</div>
                <div className="term-ln">
                  <span className="t-prompt">$</span> <span className="t-function">gcloud</span>{' '}
                  <span className="t-string">auth application-default login</span>
                </div>
                <div className="muted"># run that in a terminal, then retry. berglas-ui uses your own google identity and iam permissions.</div>
                <div className="row">
                  <button onClick={app.retry}>retry</button>
                </div>
              </div>
            )}

            {session.kind === 'ready' && (
              <div className={`layout${active ? ' has-side' : ''}${comparingPin ? ' comparing' : ''}${sidebar.collapsed ? ' side-hidden' : ''}`}>
                <div className="left">
                  <Sources
                    sources={app.sources}
                    configPath={app.configPath}
                    saveError={app.configError}
                    active={active}
                    onSelect={(s) => {
                      if (!active || sourceId(active) !== sourceId(s)) {
                        leave.guard(() => {
                          app.setActive(s)
                          setSelected(null)
                          setCreating(false)
                          setView('secret')
                        })
                      }
                    }}
                    onAdd={(s) => {
                      const err = app.checkSource(s)
                      if (err) return err
                      leave.guard(() => {
                        app.addSource(s)
                        setSelected(null)
                        setCreating(false)
                        setView('secret')
                      })
                      return ''
                    }}
                    onRemove={(s) => {
                      // removing the open source closes what is open in it
                      if (active && sourceId(active) === sourceId(s))
                        leave.guard(() => {
                          setSelected(null)
                          app.removeSource(s)
                        })
                      else app.removeSource(s)
                    }}
                    onSetup={setup.show}
                  />
                  {active && (
                    <SecretList
                      ref={filterRef}
                      source={active}
                      list={list}
                      selected={selected}
                      onSelect={select}
                      quick={<QuickList favorites={app.favorites} recent={app.recent} watch={app.watch} sources={app.sources} active={active} selected={selected} onOpen={openRef} changes={watch.changes} recentCollapsed={app.recentCollapsed} onRecentCollapsed={app.setRecentCollapsed} onRemoveRecent={app.removeRecent} />}
                      onCreate={() =>
                        leave.guard(() => {
                          setSelected(null)
                          setCreateInitial(null)
                          setCreating(true)
                          setView('secret')
                        })
                      }
                    />
                  )}
                </div>

                {/* zoomed out only: the matrix over the overview, always in view */}
                {active && (
                  <div className="side-col">
                    {matrix && (
                      <MatrixPane
                        source={active}
                        matrix={matrix}
                        selected={selected}
                        onSelect={select}
                        sort={matrixSort}
                        onSort={setMatrixSort}
                        onDrift={openDrift}
                        driftOpen={shownView === 'drift'}
                        onToggleDrift={drift.services.length > 0 ? () => leave.guard(() => setView(shownView === 'drift' ? 'secret' : 'drift')) : undefined}
                      />
                    )}
                    <OverviewPane source={active} list={list} onSelect={select} />
                  </div>
                )}

                {active && (
                  <div className={pinShown ? 'main-area with-pin' : 'main-area'}>
                    {pinned && pinShown && (
                      <PinnedPane
                        key={`${pinnedId(pinned)}|${base ? `${base.parent}/${base.name}` : ''}`}
                        pinned={pinned}
                        group={app.sources.find((x) => x.backend === pinned.ref.backend && x.parent === pinned.ref.parent)?.group}
                        onUnpin={unpin}
                        onCopy={copyText}
                        onValue={setPinnedValue}
                        onHide={clearPinnedValue}
                        onToast={setToast}
                      />
                    )}

                    {shownView === 'overview' ? (
                      <div className="right single">
                        <OverviewPane source={active} list={list} onSelect={select} titleTabs={titleTabs} />
                      </div>
                    ) : shownView === 'matrix' && matrix ? (
                      <div className="right single">
                        <MatrixPane source={active} matrix={matrix} selected={selected} onSelect={select} sort={matrixSort} onSort={setMatrixSort} onDrift={openDrift} titleTabs={titleTabs} />
                      </div>
                    ) : shownView === 'drift' ? (
                      <div className="right single">
                        <DriftPane drift={drift} onSelect={select} titleTabs={titleTabs} />
                      </div>
                    ) : creating ? (
                      <div className="right single">
                        <CreateSecret
                          titleTabs={titleTabs}
                          key={`${sourceId(active)}|${createInitial?.id ?? ''}`}
                          // a duplicate from a read-only source starts in the first one it can go to
                          source={createInitial?.duplicate && !dupTargets.some((t) => sourceId(t) === sourceId(active)) ? (dupTargets[0] ?? active) : active}
                          initial={createInitial ?? undefined}
                          targets={createInitial?.duplicate ? dupTargets : undefined}
                          onDirty={leave.setDirty}
                          onCancel={() => {
                            setCreating(false)
                            setCreateInitial(null)
                          }}
                          onCreated={(s) => {
                            setCreateInitial(null)
                            setToast('created')
                            setCreating(false)
                            // a duplicate may have gone to another source: open it there
                            const to = app.sources.find((x) => x.backend === s.backend && x.parent === s.parent)
                            if (to && sourceId(to) !== sourceId(active)) app.setActive(to)
                            setListRev((n) => n + 1)
                            setSelected(s.name)
                          }}
                        />
                      </div>
                    ) : base ? (
                      <SecretDetail
                        key={`${base.backend}:${base.parent}/${base.name}`}
                        base={base}
                        dropped={dropEdit}
                        marks={{
                          favorite: hasRef(app.favorites, base),
                          watched: hasRef(app.watch, base),
                          onFavorite: () => app.toggleFavorite(base),
                          onWatch: () => app.toggleWatch(base),
                          onDuplicate: dupTargets.length ? () => duplicate(base) : undefined,
                          onCopyLink: () => {
                            copySecret(linkFor(base), app.settings.clipboardClearSeconds, setToast).then(
                              () => setToast(app.settings.clipboardClearSeconds > 0 ? `link copied · clears in ${app.settings.clipboardClearSeconds}s` : 'link copied'),
                              (e) => setErrorLine(`Couldn't copy the link — ${e instanceof Error ? e.message : String(e)}`),
                            )
                          },
                        }}
                        onDroppedUsed={() => setDropEdit(null)}
                        group={active.group}
                        onToast={setToast}
                        onEditing={setEditing}
                        onDirty={leave.setDirty}
                        onDeleted={() => {
                          setSelected(null)
                          setListRev((n) => n + 1)
                        }}
                        onSaved={() => setListRev((n) => n + 1)}
                        showVersions={shownView === 'versions'}
                        titleTabs={titleTabs}
                        wideTabs={comparingPin ? wideTabs : undefined}
                        wideAlt={wideAlt}
                        pinned={pinned}
                        onPin={(p) => {
                          pin(p)
                          setToast(`pinned ${p.ref.name} — open another secret to compare`)
                        }}
                      />
                    ) : (
                      <>
                        {/* nothing open: overview and matrix here at normal width; zoomed out they are in the side column */}
                        <div className={matrix ? 'right overview normal-only' : 'right overview single normal-only'}>
                          <OverviewPane source={active} list={list} onSelect={select} titleTabs={titleTabs} />
                          {matrix && <MatrixPane source={active} matrix={matrix} selected={selected} onSelect={select} sort={matrixSort} onSort={setMatrixSort} onDrift={openDrift} />}
                        </div>
                        <div className="right single wide-only">
                          <div className="card pane">
                            <h2>secret</h2>
                            <div className="body">
                              <div className="muted"># pick a secret in the list or the matrix. values stay hidden until you reveal them.</div>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </main>
        </SettingsActionsContext.Provider>
      </SettingsContext.Provider>

      <Credit />
      <FindBar f={find} />
      {session.kind === 'ready' && <Palette p={palette} />}
      <Settings
        s={settingsScreen}
        skin="terminal"
        theme={theme}
        sources={app.sources}
        choices={settingsChoices}
        identity={{
          options: ids.options,
          current: ids.current,
          serviceAccount: app.identity.impersonateServiceAccount ?? '',
          quotaProject: app.identity.quotaProject ?? '',
          switching: app.switching,
          error: app.configError.startsWith("couldn't switch identity") ? app.configError : '',
          apply: (sa, quota) => leave.guard(() => void app.setIdentity(sa, quota)),
        }}
        configPath={app.configPath}
        version={session.kind === 'ready' || session.kind === 'no-credentials' ? session.status.version : ''}
      />
      <Setup s={setup} configPath={app.configPath} />
      <LeaveDialog g={leave} />
      <ShortcutSheet s={shortcuts} />
      <LockScreen l={lockState} />
      {linkAsk && (
        <LinkDialog
          target={linkAsk}
          onCancel={() => setLinkAsk(null)}
          onAdd={() => {
            const t = linkAsk
            setLinkAsk(null)
            const src = { backend: t.backend, parent: t.parent }
            const err = app.checkSource(src)
            if (err) setErrorLine(`Couldn't add ${t.parent} — ${err}`)
            else
              leave.guard(() => {
                app.addSource(src)
                setCreating(false)
                setView('secret')
                select(t.name)
              })
          }}
        />
      )}
      {session.kind === 'ready' && active && (
        <FileDrop drop={drop} picker={picker} sourceName={active.label || active.parent} group={active.group} writable={writable} />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {app.removed && (
        <div className="toast undo-bar" role="status">
          <span>removed {sourceName(app.removed)} from the list. nothing was deleted.</span>
          <button onClick={app.undoRemove}>undo</button>
          <button onClick={app.dismissRemoved} aria-label="dismiss">
            ✕
          </button>
        </div>
      )}
    </>
  )
}
