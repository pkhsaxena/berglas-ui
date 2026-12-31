# berglas-ui reference

An unofficial desktop and web UI for [berglas](https://github.com/GoogleCloudPlatform/berglas)
secrets, on both of its backends: Cloud Storage + KMS (`berglas://`) and Secret Manager (`sm://`).

> Not an official Google project, and not affiliated with or endorsed by Google.

This is the technical reference: install, credentials, the config file, the mac app, UI development, the security model and the API. **New here? Start with the [README](../README.md)** and the [user guide](GUIDE.md): everything the app does, in plain language.

<p>
  <img src="screenshots/native-prod.png" alt="The native skin on demo data in the system's dark mode: a production secret under a red banner, with the service by environment matrix and the overview beside it" width="49%">
  <img src="screenshots/terminal-drift.png" alt="The terminal skin on demo data: one service's keys compared across dev, staging and prod, with missing keys and a prod equals staging check" width="49%">
</p>

Both skins on demo data (`BERGLAS_UI_DEMO=1`): **native** on a production secret, **terminal**
comparing one service's keys across its environments. Also: a
[revealed `.env` secret](screenshots/terminal-secret.png) and
[the ⌘K palette in Catppuccin Mocha](screenshots/native-palette-mocha.png).

## why it's safe

- **values don't travel:** key drift compares fingerprints. The core decrypts and returns one
  HMAC per key, under a key made fresh each run, so no value reaches the ui. Reveal is a click,
  hides itself after a minute, and copies clear from the clipboard.
- **typed confirmation:** writes and deletes to protected names (`protect:` globs, e.g.
  `*-prod-*`, matched against the whole name and against its last part after a `/`) need a typed confirmation (the word `confirm` to save, also to a file, and to delete; every delete asks for it); the core refuses them otherwise (`428`). Prod secrets sit
  under a red banner.
- **review before save:** every edit, create and restore shows the diff, with warnings for
  duplicate keys and empty values, and writes nothing until you save. If someone saved in
  between, your save is refused instead of overwriting theirs.
- **exports:** **save to file** asks first; the mac app writes the file mode 600.
- **audit log** (turn on with `auditLog:`): one JSON line per write or export (who, what, which
  version), never a value.
- **local only:** the core listens on loopback, behind a passkey sign-in (Touch ID, Windows
  Hello, your phone) and Host and Origin checks. The mac app has no port at all.
- **mac app:** the window is left out of screenshots, recordings and screen sharing; it locks
  on demand or after idle (`lockAfterMinutes`), with Touch ID to unlock.

## features

- one window for buckets (Storage + KMS) and projects (Secret Manager), grouped by service and
  environment, with dev / staging / prod colors
- reveal, filter and copy `.env` keys (or the whole file as shell `export` lines); versions, diffs and restore
- edit key by key with a review step; create, delete, conflicts handled
- key drift across environments, a service × environment matrix and an overview
- pin a secret and compare others against it
- ⌘K command palette, `?` for every shortcut, favourites and recents, watch a secret for new versions
- `berglas-ui://` links, drop a file to use as a value, save to file
- `berglas-ui env` and `berglas-ui exec` load a `.env` secret's keys into a shell or a program
- a setup guide on first run: several sources at once, their name groups and protected names
- two skins (native, the default, and terminal) and themes including the four Catppuccin flavours
- mac app: native menus, find in page, Touch ID lock, hidden from screen capture

Every feature, and how it is tested, is listed in
[`ui/src/skins/FEATURES.md`](../ui/src/skins/FEATURES.md).

## quick start

Try it on made-up secrets first. Demo mode keeps everything in memory, needs no Google
credentials and never touches your config:

```bash
npm --prefix ui install && npm --prefix ui run build   # builds into core/webui/dist
cd core && go run ./cmd/berglas-ui -demo -open
```

Then on your own secrets:

```bash
gcloud auth application-default login
cd core && go run ./cmd/berglas-ui -open
```

and the setup guide opens: add your buckets and projects (several at once, or paste a list),
check each one is reachable, pick how their names group and which names are protected, then save.
Skip it to add sources one at a time under **sources**. Needs Go (see `core/go.mod`) and Node. For the
mac app, see [releases](#releases).

```
core/   Go: a localhost JSON api over the berglas library; embeds the built ui; the mac app (Wails)
ui/     React + Vite + TypeScript; talks only to the core's api (see ui/src/core/api.ts)
```

## releases

Each release has the mac app (one universal `.dmg`), the browser version's binaries for macOS
and Linux (amd64 and arm64) with their `checksums.txt`, and the Docker image
`ghcr.io/pkhsaxena/berglas-ui` (tagged with the version, e.g. `0.1.1`, and `latest`). The
installer picks the one you want:

```bash
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh
scripts/install.sh              # the same, from a checkout
```

In a terminal it asks numbered questions, each with a default, then shows a summary and
changes nothing until you confirm. Options answer the questions ahead (after `| sh -s --`
when piped). Without a terminal, or with `--yes`, it asks nothing and uses the defaults; then
replacing an installed app, binary or container needs `--yes`.

| option | what it does |
| --- | --- |
| `--app` | the mac app from the release's `.dmg`, into `/Applications` (the default on macOS) |
| `--from-source` | the mac app, built on this mac from the release's source (needs Xcode's command line tools, Go and Node) |
| `--binary` | the command line version, into `~/.local/bin` (the default on Linux) |
| `--docker` | the browser version in Docker, kept running (see [in Docker](#run)) |
| `--version V` | a release instead of the latest; `--from-source` also takes a branch or commit |
| `--dest DIR` | where the app or the binary goes, e.g. `~/Applications`, which needs no admin |
| `--universal` | `--from-source`: one app for Apple silicon and Intel (always, on an Intel mac) |
| `--port N`, `--demo` | `--docker`: another port than 8080; made-up secrets, nothing saved |
| `--open`, `--yes` | open the app when done; ask nothing |

Every download is checked against the release's SHA-256 checksums. Releases after v0.1.1 also
publish the `.dmg`'s; for earlier ones the installer says it can't check it and asks first.
Nothing runs with `sudo`: if a folder isn't yours to write, it stops and suggests another. A
running app is quit before it's replaced, and the new one is copied next to the old one
before they swap, so a failed install leaves the old app in place. Each step's output goes to
a log; when a step fails, the installer prints the end of the log and keeps it.

`--from-source` packs the source into a tarball (GitHub's, or `git archive` when run from a
checkout, which it also offers to build) and builds it in a temporary folder, so uncommitted
changes, `node_modules` and `dist/` stay out. `scripts/install-mac.sh`, which did this before,
now runs `scripts/install.sh --from-source`. To only build:

```bash
scripts/build-mac.sh            # → dist/berglas-ui.app; UNIVERSAL=1 for Apple silicon + Intel
open dist/berglas-ui.app
scripts/build-mac.sh --dmg      # also → dist/berglas-ui-<version>-<arch>.dmg, a drag-to-Applications disk image
```

It needs Xcode's command line tools, Go and Node. The build is **signed ad hoc and not
notarized**. A copy downloaded in a browser is marked as coming from the internet, so
Gatekeeper blocks it until it's allowed once in System Settings → Privacy & Security → Open
Anyway. The installer downloads with `curl`, which doesn't mark it, and checks the checksum
instead. Handing it out without either needs a Developer ID signature and notarization.
The browser version
is one Go binary with the ui embedded (`cd core && go build ./cmd/berglas-ui`, after building
the ui) and runs wherever Go does;
the desktop app is macOS only for now.

---

## features in detail

- **skins:** `native` (the default) and `terminal`, both with every feature. `skin:` in the
  config picks one; the header's **skin** picker saves the choice and reloads.
- **themes:** each skin has its own names, saved as `theme:`. terminal: Dracula, GitHub light,
  Gruvbox, Monokai, Nord, Solarized dark and light; native: System (follows the OS), Light, Dark.
  Both also have `Catppuccin Latte`, `Frappé`, `Macchiato` and `Mocha`, with Latte's accents
  darkened so every text colour reaches 4.5:1.
- **environment colors** (`core/envtone.ts`): a secret's environment comes from the `{env}`
  placeholder of the source's `group` pattern, or else a word in its name (`prod`, `production`
  → prod; `nonprod`, `staging`, `uat`, `qa` → staging; `dev`, `local`, `sandbox` → dev). List
  rows, badges and matrix columns are colored by it; a prod secret gets a red **production**
  banner (saying whether it is protected or read-only), the others a thin colored strip.
- **key drift** (`core/drift.ts`, core `drift.go`): the **drift** tab, or **compare keys** on a
  matrix row, compares one service's keys across its environments: which keys are missing where,
  which values match (a letter per distinct value), empty values, quote-only differences, and a
  check when prod has the same value as a non-prod environment while the others differ. It
  decrypts every environment of the service, so it runs only when you ask.
- **command palette** (`core/palette.ts`): ⌘K (Ctrl+K; in the mac app also Go → Go To…) jumps
  to any secret of the open source, or of another source seen this session, switches source, or
  runs an action (new, refresh, views, compare keys, find, zoom, theme, skin, time zone, act as,
  lock, settings).
- **settings screen** (`core/settingsModel.ts`): ⌘, (Ctrl+,; in the mac app also Go →
  Settings…) opens every setting of the config file in sections, with a search box. Most settings
  are saved the moment you change them. **Safety settings** (read-only, protected names, the lock,
  reveal and clipboard timers, screen capture, Universal Clipboard, the audit log, and each source's read-only and
  protected names) are collected instead: a bar lists what would change, and **save safety
  settings…** then **confirm** writes all of them in one save. Until then the saved values stay in
  force, and closing with unsaved ones asks first. A safety change is also written to the audit
  log (to the old file too when the change moves or turns off the log).
- **favourites and recents:** ☆ on a secret stars it; favourites and the last five secrets you
  opened, from any source, sit above the list and lead ⌘K; the **recent** heading folds the list
  and × takes one off it. Saved in the config (names only).
- **watch:** **watch** on a secret, and the core checks it for new versions every
  `watchMinutes` (default 5). Changes you didn't make show under **changed** above the list
  until you open them, and the mac app posts a notification (macOS asks permission once).
- **links:** **copy link** on a secret gives `berglas-ui://open?backend=…&parent=…&name=…`, which
  opens the mac app at that secret. It holds no value and only navigates; a source you haven't
  added is asked about first.
- **drop a file** onto the window to use it as a value: a dialog searches the open source for
  the secret to replace (the open one first), or names a new secret (after the file, or what you
  type). Either opens straight on the review screen; nothing is written until you save.
- **save to file:** after a reveal, **save to file…** writes that version as plain text after a
  confirmation (and the word `confirm` typed for protected secrets). In the mac app the core asks where
  with a Save dialog, writes mode 600 and logs an `export` line (path, no value); in a browser it
  is a download.
- **dropdowns** are the app's own: each opens with a search box that keeps the options
  containing what you type; ↑↓ and Enter pick, Esc closes.

## credentials

The core uses Google Application Default Credentials, so you act as yourself and Cloud IAM
decides what you can see. Once per machine:

```bash
gcloud auth application-default login
```

To work as a service account instead (impersonation; you need
`roles/iam.serviceAccountTokenCreator` on it), list the identities you switch between in the
config. An **act as** picker then appears on the account line (and in ⌘K), and the choice is saved:

```yaml
credentials:
  choices:
    - label: deployer
      impersonateServiceAccount: deployer@my-project.iam.gserviceaccount.com
    - label: reader, billed to ops
      impersonateServiceAccount: reader@my-project.iam.gserviceaccount.com
      quotaProject: ops-project
```

"you (your gcloud login)" is always offered. Switching drops cached lists and closes the open
secret. It can't switch to another Google user: ADC holds one login, so that takes
`gcloud auth application-default login` again.

## run

The core picks a free port on 127.0.0.1 and serves the ui at `http://berglas-ui.localhost:<port>`.
Flags: `-listen` (default `127.0.0.1:0`, a random port), `-open`, `-api-only`,
`-allow-non-loopback` (containers only), `-demo`, `-config`, `-passkeys`.

**signing in** is with a passkey. The first time, no passkey exists yet, so the core prints a
one-time setup link: open it, and register a passkey with Touch ID, Windows Hello or your
phone. From then on, open the address and sign in with the passkey; the core prints no link.
- a sign-in lasts 12 hours, or until the core restarts
- the passkeys' public halves are kept in `passkeys.json` next to the config file (mode 600).
  Nothing in it signs anyone in, but the core refuses the file if other users can write it,
  since writing it adds a passkey
- add passkeys for other browsers or devices, remove them, or sign out in **settings → browser
  version → passkeys**. The last one can't be removed
- lost every passkey? delete `passkeys.json` and restart the core for a new setup link
- passkeys belong to the name `berglas-ui.localhost`. Browsers send every `*.localhost` name to
  your own machine, and the name keeps these passkeys apart from other localhost sites'.
  Opening `localhost` or `127.0.0.1` redirects there
- `-passkeys=false` (or `BERGLAS_UI_PASSKEYS=0`) signs in the old way instead: each launch
  prints a link with a new token, and the api also takes it as `Authorization: Bearer`. A
  `-demo` run without `-config` does this too, so demo passkeys don't pile up in your keychain

**in Docker**, the browser version can run in the background and open from a bookmark. The
installer starts the published image as the container `berglas-ui`, with the hardening below:

```bash
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh -s -- --docker
docker logs berglas-ui          # the one-time setup link again
```

Or build the image from a checkout with compose:

```bash
docker compose -f docker/compose.yaml up -d
docker compose -f docker/compose.yaml logs berglas-ui   # the one-time setup link
```

Then bookmark `http://berglas-ui.localhost:8080`. It restarts with Docker, and uses your
`~/.config/gcloud` (read-only) and `~/.berglas-ui`. `BERGLAS_UI_PORT=9090` (compose) or
`--port 9090` (the installer) picks another port. The port is published on loopback only, the
container's filesystem is read-only, and it has no capabilities. The installer handles Linux
itself; with compose, on Linux, run it as you, so the container can read
your gcloud files, and create `~/.berglas-ui` first (Docker would create it owned by root):
`mkdir -p ~/.berglas-ui`, then
`BERGLAS_UI_USER=$(id -u):$(id -g) docker compose -f docker/compose.yaml up -d`. The lock
unlocks with your passkey. The mac app's other extras (hiding from screen capture, the
clipboard handling) don't apply in a browser.

**demo mode** (`-demo`, or `BERGLAS_UI_DEMO=1` for the mac app) serves made-up secrets from
memory (`demo-bucket`, grouped by `{service}-{env}-env`, and `demo-project`) with version
history. Nothing reaches Google Cloud, edits vanish on exit, and a throwaway config is used
unless `-config` (or `BERGLAS_UI_CONFIG`) is given. It's for trying the ui and developing skins.

### load a secret into a shell or a program

Two read-only commands put the keys of a `.env` secret into an environment, so a program reads
them as ordinary environment variables. A program can't change the shell that started it, so
`env` prints commands for the shell to run, and `exec` starts the program itself.

```bash
berglas-ui exec app-dev-env -- npm start        # run one program with the keys set
eval "$(berglas-ui env app-dev-env)"            # set them in this shell (sh, bash, zsh)
berglas-ui env app-dev-env | source             # the same in fish
berglas-ui env -keys app-dev-env                # list the key names, no values
```

Prefer `exec`. The values never pass through a shell, the screen or a file, and only that
program (and what it starts) gets them. On macOS and Linux berglas-ui replaces itself with the
program, as `berglas exec` does, so signals and the exit code are the program's own. Keys set
with `env` stay in the shell for every command run after it.

**which secret**: a reference, `berglas://bucket/object` or `sm://project/name`, optionally with
`#generation` or `#version`; or a bare name, looked up in every source in the config file. A
bare name must be in exactly one source, and every source must answer the lookup: if one can't
be listed, the command fails rather than risk loading a same-named secret from the wrong place.
Give a reference to skip the lookup. The commands use the config's identity (`credentials`),
like the ui.

**protected names**: a secret whose name matches a `protect` pattern is refused unless you pass
`-allow-protected`, which also prints a note on stderr naming it.

**flags** (before or after the name): `-only KEY1,KEY2` loads just those keys, `-config`,
`-demo` (the made-up demo secrets). `env` also takes `-shell sh|bash|zsh|ksh|dash|fish` (default:
from `$SHELL`), `-keys`, and `-print`. When its output goes straight to a terminal, `env` prints the
key names, and the same command line to load them, instead of the values, so values don't end up in your
scrollback; `-print` prints them anyway.

**how values are read**: the file is split into keys the way the ui does it (the last line for a
key wins; a quoted value can span lines). Values are then read as dotenv loaders read them:
- `'…'` is taken as written
- `"…"` turns `\n`, `\r`, `\t`, `\"` and `\\` into the characters they stand for
- an unquoted value ends at a ` #` comment and is trimmed, so `KEY= # note` is empty while
  `KEY=#hash` is `#hash`
- nothing is expanded: `$VAR` stays as written

This differs from the ui's **copy as export lines**, which only removes one pair of surrounding
quotes.

**errors**: these stop the command with nothing printed or run, and the error names the key and
line, never the value:
- the secret isn't a `.env` file (fewer than 80% of its lines are `KEY=value`)
- a quote is never closed, or text follows a closing quote
- a value holds a NUL byte
- `-only` names a key that isn't there

A key with `.` or `-` isn't a shell variable name: `env` skips it with a note on stderr (and
fails if `-only` asks for it), and `exec` passes it to the program.

Nothing is written to Google Cloud, to disk or to the audit log, and values never appear in
errors. Environment variables are readable by the program and everything it starts, and by
anyone who can inspect its processes as you (`ps eww`, `/proc/<pid>/environ`).

### config file

Settings and sources live in a YAML file, so they survive restarts. Because the port is random,
the page's origin changes on every launch, so browser storage can't hold them. The file is
created on first save. Hand edits and top-level comments are kept when the ui writes to it, but
comments inside a `sources` entry are lost when you add or remove a source from the ui. Unknown
keys are an error, so a typo like `readonly` fails at startup instead of being silently ignored.

- default location: `~/.berglas-ui/config.yaml` (on Windows `%USERPROFILE%\.berglas-ui\config.yaml`)
- override: `-config <path>` or `BERGLAS_UI_CONFIG`
- the settings screen (⌘,) edits this same file; there is no second store. A save is one atomic
  write (owner-only, `0600`) and is all or nothing: one bad value and none of it is written.
- changes made in the settings screen apply at once, except `allowScreenCapture`, `listen` and
  `openBrowser`, which are read at startup. Hand edits to the file are also read at startup only.

```yaml
listen: 127.0.0.1:0          # -listen / BERGLAS_UI_LISTEN win; port 0 = a free port
openBrowser: true            # open the ui on startup (same as -open)
skin: terminal
theme: Dracula
zoom: 100                    # scale the whole ui, 50-200 percent (also the header's zoom menu)
timeZone: local              # times in the system zone, or utc (also a switch in the header)
envOrder: sorted             # .env views sorted by section and key, or file
readOnly: false              # refuse every write, everywhere
protect: ["*-prod-*"]        # writes/deletes to matching names need a typed confirmation
revealSeconds: 60            # hide revealed values and diffs after this; 0 = never
clipboardClearSeconds: 30    # clear every copy (values, keys, links) after this; 0 = never
cacheSeconds: 600            # keep secret/version lists (never values) for revisits; 0 = off
cacheEntries: 500            # at most this many cached lists, least recently used out first
auditLog: ~/.berglas-ui/audit.log   # one json line per write, export or safety settings change; empty = off
watchMinutes: 5              # how often watched secrets are checked
lockAfterMinutes: 15         # lock after this long without input; 0 = never
allowScreenCapture: false    # mac app: let screenshots and screen sharing see the window
allowUniversalClipboard: false  # mac app: let copies reach your other Apple devices
credentials:                 # who the core acts as; switch between choices in the ui
  impersonateServiceAccount: reader@my-project.iam.gserviceaccount.com
  quotaProject: my-project
sources:
  - backend: storage         # cloud storage + kms (berglas://bucket/...)
    parent: my-bucket
    label: team secrets      # shown instead of the bucket name
    kmsKey: projects/my-project/locations/global/keyRings/berglas/cryptoKeys/berglas-key
    group: "{service}-{env}-env"   # group the list by {service}, label rows by {env}
    protect: ["root-*"]      # added to the global patterns, for this source only
    default: true            # open this source on startup
  - backend: sm              # secret manager (sm://project/...)
    parent: my-project       # the project ID; a project number is refused
    readOnly: true
```

The ui also keeps `favorites`, `recent` and `watch` here (source and name only).

| key | what it does | enforced by |
|---|---|---|
| `readOnly` (global or per source) | create, update, delete, grant, revoke and bootstrap answer `403 read_only`; the ui hides them | core |
| `protect` (global + per source) | `path.Match` globs; a matching name can only be written, deleted or saved to a file with its name in the `X-Berglas-Confirm` header, percent-encoded as `encodeURIComponent` does (`428 confirm_required` otherwise; a plain ASCII name may be sent as is). The ui asks you to type it | core |
| `sm` parents | the project's ID, never its number: the rules above match the parent as written, so a source given by number fails to load and a write by number answers `400 project_number` | core |
| `kmsKey` (per storage source) | default key for new secrets; the ui prefills it and the core fills it in when a create omits it | core |
| `revealSeconds`, `clipboardClearSeconds` | auto-hide for values and diffs; every copy the app makes (values, keys, whole files, links) is cleared after `clipboardClearSeconds`; clearing only happens if the clipboard still holds the copied value, and the browser has to allow the page to read it, otherwise you are told it was not cleared | ui |
| `zoom` | scales the whole ui. Zooming out gives the layout more room, the way browser zoom does: at 67% a 1440px window gets the wide layout (panes side by side) | ui |
| `cacheSeconds`, `cacheEntries` | lists of secrets and versions (names and times, never values) seen before show at once on a revisit while a fresh copy loads. The open secret's versions and the open source's list are fetched again when the window regains focus (at most every 5 s) and when you click the secret already open (`core/refresh.ts`), so a version saved elsewhere shows up without waiting for anything. Each expires `cacheSeconds` after it was fetched; at most `cacheEntries` are kept. Either at 0 turns the cache off | ui |
| `auditLog` | appends `{time, actor, action, backend, parent, name, version, path, result, error}` per write or export attempt (never values), file mode 0600. `actor` is the impersonated service account when there is one, else your login's email as Google reports it (empty if it can't be told). A change to a safety setting from the settings screen adds `{action: "settings change", changes: ["readOnly: false → true", …]}`, in the file in use before the change and, if the change moved the log, in the new one. Also logged: a write the config turned down (`{action: "refused", request, error}`, e.g. read-only or a missing confirm), a switch of the identity acted as (`settings change`, `act as: … → …`), and a passkey added or removed (`{action: "passkey added" / "passkey removed", changes: [its name]}`). A storage update that wrote the new version but couldn't copy the old version's readers onto it is a save, logged `ok` with a `warning`, and the ui shows the warning. If a line cannot be written, the write has still happened and the ui shows an error | core |
| `credentials` | every call is made as `impersonateServiceAccount` (your ADC identity needs `roles/iam.serviceAccountTokenCreator` on it), with quota billed to `quotaProject`; `choices` feeds the **act as** picker | core |
| `label`, `group`, `default` | display only; `group` also adds the service × env matrix and drift (click an env header to sort rows: newest first, oldest first, default) | ui |
| `timeZone`, `envOrder` | `local` / `utc`; `sorted` / `file` (the stored file is never reordered) | ui |
| `openBrowser`, `listen`, `allowScreenCapture` | startup only | core |

### mac app

The same ui and core in a native window (Wails v3, the system's WKWebView), so no browser and
no port: the web view hands requests to Go in-process. It reads the same
`~/.berglas-ui/config.yaml` and the same gcloud credentials, and finds them when started from
Finder. Building it: [releases](#releases).

- **clipboard and links:** a web view only lets a page touch the clipboard inside a click, so
  copies and the auto-clear go through the core (`/api/desktop/clipboard`); no route reads the
  clipboard back. `mailto:` and `http(s)` links open in your mail app or browser; other schemes
  are refused.
- **menus:** the standard app and Edit (⌘C ⌘V ⌘X ⌘A, undo) menus; Find (find ⌘F, next ⌘G,
  previous ⇧⌘G); Go (Go To… ⌘K; Settings… ⌘,; Set Up Sources…; Keyboard Shortcuts; Lock ⌘L); View (hide or show the side bar ⌘B; zoom in ⌘=, zoom out ⌘-, actual size ⌘0,
  reload ⌘R, full screen); Window.
- **lock:** Go → Lock, **Lock now** in ⌘K, or `lockAfterMinutes`. Unlocking asks for Touch ID
  (or the login password). An open editor keeps its draft under the lock.
- **hidden from screen capture** unless `allowScreenCapture: true` (read at startup).
- **links:** `Info.plist` registers the `berglas-ui://` scheme.
- **self-test (development):** `BERGLAS_UI_DEMO=1 BERGLAS_UI_SELFTEST=full` drives every
  testable feature inside the real window (both skins: `BERGLAS_UI_SKIN=native`), prints each
  step and then `SELFTEST [...]`, and quits. It writes secrets, so it only runs with the demo
  store, and it overwrites the clipboard. `BERGLAS_UI_SELFTEST=status` only checks that
  credentials are found; `layout` reports whether the page itself can scroll in the window.
  CI runs full and layout on every skin with `scripts/selftest-ci.sh` (the "mac app
  (self-test)" job); run the same script locally after `scripts/build-mac.sh`.

### ui development

```bash
cd core && go run ./cmd/berglas-ui -api-only -listen 127.0.0.1:8740   # terminal 1
npm --prefix ui run dev        # terminal 2; proxies /api to $BERGLAS_UI_CORE or 127.0.0.1:8740
```

Open the printed link with the port changed to vite's (5173) so the cookie is set for that origin.

## changing the ui

The ui is split so the look can be replaced without touching behaviour:

```
ui/src/core/            no markup, no css: api client, .env parsing, diffing, time formatting
ui/src/core/hooks/      everything a screen needs: useApp (session, config, sources),
                        useSecretList, useSecret (versions, reveal, copy), and the edit/diff hooks
ui/src/skins/terminal/  the terminal-pane look: components, css and theme presets
ui/src/skins/native/    a Mac-style window: sidebar, segmented controls, light and dark themes
ui/src/skins/registry.ts  the skins this build has; main.tsx loads the one the config names
ui/src/skins/FEATURES.md  every ui feature a skin must offer, where it lives in core, how it is verified
```

To build a new look, add `ui/src/skins/<name>/` whose `index` exports an `App` built on the
hooks, and add it to `SKINS` in `registry.ts`. Work through
[`ui/src/skins/FEATURES.md`](../ui/src/skins/FEATURES.md): a skin is done when it has every row.
Skins must not call `fetch` or parse values themselves; anything a second skin would also need
belongs in `core/`. Each skin is its own chunk, so only the chosen skin's code and css load.

## editing

### sorted .env views

`.env` secrets are shown sorted (switch with **sorted · file order** next to env/raw):

- the file is read as blocks separated by blank lines; comment lines at the top of a block are
  that block's section header (`# Server` over `PORT`, `READ_TIMEOUT`, …)
- sections are listed A→Z by header, keys A→Z inside each (case-insensitive, `K2` before `K10`)
- keys in blocks without a header are listed first as "no section"; comment-only blocks (a file
  banner) are shown at the top; a comment between two keys stays with the key below it
- only the view is sorted: editing a value rewrites that key's own line, so the saved file keeps
  its order, comments and formatting. The raw tab always shows the file as stored
- **add key** can go into a section (inserted after that section's last key) or at the end of the
  file; keys added from a pin are appended at the end

### edit, review, conflicts

- **unsaved edits:** while the editor or the new-secret form holds changes, opening another
  secret, source or view (also from ⌘K, a link or a dropped file) asks **discard unsaved
  changes?** first; **keep editing** is the default.
- **edit** opens the latest value. `.env` secrets get a key/value editor, where changing a value
  rewrites only that line and keeps comments, `export` prefixes and line endings. Any secret can be
  edited as raw text.
- **review changes** shows the diff from the loaded value to your draft, with warnings for keys
  set more than once and empty values. Nothing is written until you press **save** there.
- **save unchanged…** (in the editor, when nothing changed) writes the same value again as a new
  version: whatever watches the secret for new versions, such as a cluster's secret sync, then
  picks it up again. It has the same review and confirmation as any save.
- **conflicts:** the save carries the generation (storage) or version (secret manager) you
  loaded. If someone saved in between, the save is refused instead of overwriting their change.
  For `.env` secrets, **reapply my changes to latest** replays only the keys you changed onto the
  new version and shows the review again. Keys you both changed are flagged.
  - storage: the check is atomic (a Cloud Storage precondition).
  - secret manager: berglas has no precondition, so the core re-reads the latest version just
    before writing. The race window is small but not zero.
- **restore this version…** (on an old version) opens the editor with that version's value as a
  draft against the latest, and saves it as a new version.
- **new** (list pane) creates a secret after a review step. **delete…** needs the word `confirm` typed
  and removes every version, history included.
  - storage: berglas finds generations by listing the name as a prefix, then deletes this name at
    each one. If another secret's name starts with this one (`api` and `api-key`), that fails
    partway, after some history is already gone. The core refuses such deletes up front. It only
    sees berglas secrets, so a non-secret object with the same prefix can still trip it.

### viewing and comparing

- **view tabs** (normal width): `<secret> · versions · overview · matrix · drift` sit in the
  title border of the right column's top pane. On **reveal** the value fills the right column and
  versions step aside until you pick that tab. Zoomed out, secret and versions stay side by side.
- **zoom:** the header's **zoom** menu (or ⌘= ⌘- ⌘0 in the mac app) scales the whole ui. The
  layout bands follow the ui's own width (`#root[data-width]`, set by `useLayoutWidth`), because
  css zoom never moves media queries and WebKit reads container queries at the unzoomed width.
- **filter a revealed value:** the box above a revealed or pinned `.env` value shows only keys or
  values containing what you type, under their section headings, with a count. Esc clears it.
- **find in page** (mac app, ⌘F): highlights every visible match, ⌘G / enter and ⇧⌘G / ⇧enter step
  through them, and it follows the page as it changes. Masked values are not text, so they are
  never found. In a browser, ⌘F stays the browser's.
- **diff:** in the versions table, pick `a` and `b`, then **diff a → b**.
- **pin:** **pin** keeps the shown version in its own pane while you open other secrets. Revealed
  first, its value comes along; pinned while hidden, it stays masked until you reveal it there. The pane
  appears once you open another secret and has the same details and buttons as a secret's pane
  (reveal / hide, copy value, save to file); a value shown there stays until you **hide** or
  **unpin** it (it does not hide on the reveal timer). With a pin:
  - **compare with pinned …** diffs the pinned value against the open secret's latest version.
    It works on a hidden pin too and shows only the diff; neither value is revealed.
    It reports "identical", or "same keys and values" when only comments, order or formatting
    differ.
  - revealing the open secret marks each key against the pin (`=`, `≈ quotes`, `≠ differs`,
    `+ only here`), with a one-line summary and the keys only the pinned secret has.
  - the editor marks every key `=`, `≠` (with **use pinned** to copy the pinned value) or
    `+ only here`, lists keys only the pinned secret has (with **add** or **add all**), and says
    when the draft matches the pinned secret exactly.
  - zoomed out, while a pin and a different secret are both open, the matrix/overview column
    steps aside so pinned, secret and versions share the width; overview and matrix move to tabs
    in the versions pane's title. Unpin to get the column back.
- **quotes:** values that differ only by one surrounding pair of quotes (`KEY="x"` vs `KEY=x`,
  which dotenv loaders read the same) are marked `≈ quotes only` in diffs and comparisons and
  `≈ quotes` in the editor beside a pin, instead of as changed. One-sided quotes or spaces outside
  the quotes still count as real changes.

## security model

### the browser version

The core serves secret values over plain HTTP on a local port, so:

- it binds to loopback only, and refuses other addresses unless `-allow-non-loopback` is passed
- requests with a non-localhost `Host` are rejected (DNS rebinding)
- every api call needs a session from a passkey sign-in: a random id in an HttpOnly
  SameSite=Strict cookie, kept in memory (with `-passkeys=false`: the per-launch token, as the
  cookie or `Authorization: Bearer`)
- passkey answers are checked against the exact origin the browser used, and each challenge
  works once; the setup link only works while no passkey is registered
- **Lock now** (⌘L, or in ⌘K) ends every browser's session on the core; locking after
  `lockAfterMinutes` without input ends only that browser's, so a forgotten tab elsewhere can't
  sign out the one you're using. The other tabs lock with it (they share the cookie), and a
  page whose session ended elsewhere shows the lock screen on its next request, or within 30
  seconds. Unlocking is a passkey sign-in, and the page underneath keeps its state. Without
  passkeys the lock only hides the screen
- cross-site requests are rejected via `Origin` and `Sec-Fetch-Site`
- responses are `Cache-Control: no-store`; values are never logged
- `?destination=` references are refused by `/api/resolve`, because berglas would write the
  secret to that file path

`readOnly` and `protect` guard against mistakes, not against the person at the keyboard: whoever
can use the app can change them in the settings screen (after a confirmation, and on record in
the audit log) or in the config file.

### the mac app

The mac app (`core/cmd/berglas-ui-desktop`, Wails) has no port. WKWebView serves the
`wails://` scheme through a `WKURLSchemeHandler` that hands each request in-process to
`DesktopHandler` (`core/internal/server/desktop.go`). Nothing outside the app can send it a
request, so it drops the loopback, token and origin checks. Everything else stays the same,
including read-only, protect, the audit log and `no-store`. On top of that:

- **web view:** the same content security policy (`default-src 'self'`, `connect-src 'self'`)
  applies. `scripts/build-mac.sh` builds with `-tags desktop,production` and without
  `devtools`, so the web inspector and the default context menu are compiled out.
- **links:** the ui catches clicks on outside links and sends them to `/api/desktop/open`.
  That route opens only `http`, `https` and `mailto` in the default browser; the window never
  navigates away.
- **deep links:** macOS hands `berglas-ui://open?backend=…&parent=…&name=…` links to the app.
  `parseLink` (`links.go`) checks them: the backend must be `storage` or `sm`, a field may not
  hold control characters or exceed 1024 bytes, and a parent may not hold spaces or `/`. A
  link only opens a secret. It never reveals, writes or changes settings, and a source missing
  from the config needs the user's yes before it's added.
- **screen capture:** the window is created with content protection (`NSWindowSharingNone`)
  unless `allowScreenCapture: true`, which is a safety setting.
- **lock:** `lockAfterMinutes`, or ⌘L / Go → Lock, covers the ui with the lock screen. Unlocking
  calls `LAContext` with `LAPolicyDeviceOwnerAuthentication` (Touch ID or the login password)
  through `/api/desktop/authenticate`. The page stays as it was underneath, so a draft survives.
- **clipboard:** copies and the auto-clear go through the core (`/api/desktop/clipboard`,
  `/clipboard/clear`), so they don't need a click in the page. The clear empties the clipboard
  only if it still holds what the app copied, and no route reads the clipboard back. The app
  writes `NSPasteboard` itself (`clipboard_darwin.go`; Wails' own clipboard pipes to `pbcopy`,
  which can't do this). Next to the text it adds empty `org.nspasteboard.ConcealedType` and
  `org.nspasteboard.TransientType` entries, which clipboard managers following the
  [nspasteboard.org](http://nspasteboard.org) convention take as "don't record". It prepares
  the pasteboard with `NSPasteboardContentsCurrentHostOnly`, which keeps the copy out of
  Universal Clipboard, unless `allowUniversalClipboard: true` (a safety setting, read on every
  copy). A manager that ignores the convention can still record a copy until the clear.
- **save to file:** `/api/desktop/save` takes only the ref. The core reads the value, asks for a
  path in the native Save dialog, and writes it mode 600 (also narrowing an existing file's
  mode). It needs the confirm header for protected names and audits the export with its path.
- **files:** the config and the audit log are written mode 600.
- **notifications:** watch notifications carry the secret's name, version and parent, never a
  value.
- **signing:** the build is signed ad hoc, not notarized, with no entitlements, so it isn't
  sandboxed. It runs with the user's permissions, like the `gcloud` credentials it uses.

## api

| method | path | body / query |
|---|---|---|
| GET | `/api/status` | — |
| GET, POST | `/api/config` | POST: any of `{skin, theme, zoom, timeZone, envOrder, sources, favorites, recent, recentCollapsed, watch, watchMinutes, readOnly, protect, lockAfterMinutes, revealSeconds, clipboardClearSeconds, allowScreenCapture, allowUniversalClipboard, cacheSeconds, cacheEntries, auditLog, listen, openBrowser}`, saved in one write, all or nothing |
| POST | `/api/credentials` | `{impersonateServiceAccount, quotaProject}` |
| GET | `/api/secrets` | `backend, parent, prefix` |
| GET | `/api/secrets/versions` | `backend, parent, name` |
| POST | `/api/secrets/read` | `{backend, parent, name, version?}` |
| POST | `/api/secrets/drift` | `{backend, parent, names}` → per-key fingerprints, never values |
| POST | `/api/secrets/create` | `{backend, parent, name, plaintext, kmsKey?, locations?}`; answers with the new version's metadata, never the value |
| POST | `/api/secrets/update` | `{backend, parent, name, plaintext, expectedGeneration?, expectedMetageneration?, expectedVersion?, createIfMissing?}`; answers with the new version's metadata, never the value |
| POST | `/api/secrets/delete` | `{backend, parent, name}` |
| POST | `/api/secrets/grant`, `/revoke` | `{backend, parent, name, members}` |
| GET, POST | `/api/watch`, `/api/watch/ack`, `/api/watch/check` | changes to watched secrets; ack takes `{backend, parent, name}` |
| POST | `/api/bootstrap` | `{projectId, bucket, bucketLocation?, kmsLocation?, kmsKeyRing?, kmsCryptoKey?}` |
| POST | `/api/resolve` | `{ref}` |
| GET | `/api/auth/state` | no sign-in needed: whether passkeys are on, how many, signed in |
| POST | `/api/auth/login/begin`, `/finish?id=` | passkey sign-in; no sign-in needed |
| POST | `/api/auth/register/begin`, `/finish?id=` | begin: `{name}`; the setup link's session or a signed-in one |
| POST | `/api/auth/signout` | `{everywhere?}`: true ends every browser's session (a signed-in one only) |
| GET, POST | `/api/passkeys`, `/api/passkeys/delete` | the list; delete takes `{id}` |
| | `/api/desktop/…` | mac app only: `clipboard`, `clipboard/clear`, `open`, `save`, `authenticate` |

`backend` is `storage` or `sm`. `plaintext` is base64. Generations are JSON strings.
