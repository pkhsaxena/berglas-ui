<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img src="docs/brand/logo-light.svg" alt="berglas-ui: a GUI for berglas and Google Cloud Secret Manager" width="420">
  </picture>
</h1>

<h3 align="center">Your berglas secrets, with guard rails.</h3>

<p align="center">
  A desktop and web GUI for <a href="https://github.com/GoogleCloudPlatform/berglas">berglas</a> secrets on Google Cloud (GCP), on both of its backends:<br>
  Cloud Storage + KMS (<code>berglas://</code>) and Secret Manager (<code>sm://</code>), <code>.env</code> files included.<br>
  Browse, read, compare and change your team's secrets, without the mistakes.
</p>

<p align="center">
  <a href="https://github.com/pkhsaxena/berglas-ui/actions/workflows/ci.yml"><img src="https://github.com/pkhsaxena/berglas-ui/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/pkhsaxena/berglas-ui/releases/latest"><img src="https://img.shields.io/github/v/release/pkhsaxena/berglas-ui?color=ffb454" alt="Latest release"></a>
  <a href="https://github.com/pkhsaxena/berglas-ui/pkgs/container/berglas-ui"><img src="https://img.shields.io/badge/docker-ghcr.io-30324a" alt="Docker image on ghcr.io"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-30324a" alt="License: Apache-2.0"></a>
</p>

<p align="center">
  <code>curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh</code>
</p>

<p align="center">
  <img src="docs/screenshots/hero.gif" alt="berglas-ui in 16 seconds, dark mode: opening a production .env secret under its red banner, revealing it, filtering to LOG_LEVEL and copying it, then jumping with Command K to orders-staging-env and comparing the orders service's keys across dev, staging and prod without showing any value" width="100%">
</p>

<p align="center"><sub>Not an official Google project, and not affiliated with or endorsed by Google.</sub></p>

---

## Why berglas-ui

berglas is a good way to keep secrets in Google Cloud. Working with them day to day is less
good: long `berglas access` commands, bucket and object names to remember, values printed
straight into your terminal, and nothing between you and an edit to production.

- **No paths to remember.** Your buckets and projects in one window, grouped by service, with
  dev, staging and prod side by side.
- **Hidden until you ask.** Values stay masked until you reveal them, hide again on their own,
  and copies are wiped from the clipboard.
- **Changes you can trust.** Every edit is reviewed before it's saved, production needs a
  typed `confirm`, and a save never overwrites a teammate's.
- **Nothing in between.** It runs on your computer with your own Google login. No account, no
  server, no telemetry.

## Getting started

**1. Sign in to Google once.** berglas-ui uses your own login, so you only see what your
account can see (see [Permissions](#permissions)):

```bash
gcloud auth application-default login
```

**2. Install it** (macOS or Linux, Apple silicon, Intel or ARM):

```bash
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh
```

It asks what to install, shows a summary, and changes nothing until you say yes. Every
download is checked against the release's checksums, and nothing runs with `sudo`.

<details>
<summary>Other ways to install</summary>

<br>

Add options after `sh -s --` to answer the installer's questions ahead, for example
`curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh -s -- --docker`.

| To install | Add |
| --- | --- |
| the mac app from the release (the default on macOS) | `--app` |
| the mac app, built on your mac (needs Xcode's command line tools, Go and Node) | `--from-source` |
| the command line version, then run `berglas-ui -open` (the default on Linux) | `--binary` |
| the browser version in Docker, kept running | `--docker` (`--port 9090`, `--demo`) |
| a specific version | `--version v0.1.1` |
| somewhere else | `--dest ~/Applications` (the app), `--dest /usr/local/bin` (the binary) |
| without questions, replacing what's installed | `--yes` |

Rather read it first? `curl -fsSLO https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh`, read `install.sh`, then `sh install.sh`. Or download
from [Releases](https://github.com/pkhsaxena/berglas-ui/releases) by hand and check it against
`checksums.txt`.

All the options are in `sh install.sh --help` and the [reference](docs/REFERENCE.md#releases).

</details>

**3. Add your sources.** On first run a setup guide asks for your buckets and projects, checks
each one is reachable, and suggests how their names group and which ones to protect.

<p align="center"><img src="docs/screenshots/native-setup.png" alt="The setup guide's first step: a bucket marked reachable, with suggestions for how its secret names group" width="100%"></p>

**Want to look around first?** Demo mode fills the app with made-up secrets; nothing reaches
Google Cloud:

```bash
berglas-ui -demo -open
```

**Rather keep it running in the background?** Install it with `--docker`, bookmark
`http://berglas-ui.localhost:8080` and sign in with a passkey (Touch ID, Windows Hello or your
phone). The installer prints a one-time link to register it; `docker logs berglas-ui` shows it
again. Locking signs the browser out until the passkey unlocks it:

<p align="center">
<img src="docs/screenshots/passkey-lock.gif" alt="Registering a passkey with Touch ID in Firefox, locking berglas-ui from the Command K menu, and unlocking it with the passkey" width="100%">
</p>

## A quick tour

### Everything in one window

<img src="docs/screenshots/native-prod.png" alt="The native skin on demo data in the system's dark mode: a production secret under a red banner, with the service by environment matrix and the overview beside it" width="100%">

Buckets (Storage + KMS) and projects (Secret Manager) sit together, grouped by service, each
environment in its own colour. The matrix shows every service across dev, staging and prod,
and production secrets sit under a red banner.

### Reveal and copy, safely

<img src="docs/screenshots/reveal.gif" alt="Opening a production .env secret, revealing it, filtering its keys to LOG_LEVEL and copying it; the clipboard clears in 30 seconds" width="100%">

Nothing shows until you click **Reveal**, and it hides again after a minute (or
<kbd>Esc</kbd>). `.env` secrets open as a table: filter keys and values, copy one key, or copy
them all as `export` lines. Anything you copy is wiped from the clipboard after 30 seconds.

### Edit with a review step

<img src="docs/screenshots/edit.gif" alt="Editing a protected production secret: changing LOG_LEVEL, adding FEATURE_REFUNDS, reviewing the diff of one added and one changed key; Save to production stays disabled until confirm is typed, then a new version is saved" width="100%">

Change keys one by one or paste `KEY=value` lines, then see exactly what will change. Names you
protect (say `*-prod-*`) need the word `confirm` typed before a save or a delete.

### Never overwrite a teammate

<img src="docs/screenshots/conflict.gif" alt="Changing TIMEOUT_MS while a teammate saves a new QUEUE_URL; the save is refused, Reapply my changes to the latest shows only TIMEOUT_MS, and the saved secret has both changes" width="100%">

If someone saved while you were editing, your save is refused instead of overwriting theirs.
One click reapplies your change on top of the latest version.

### Compare environments without seeing values

<img src="docs/screenshots/compare.gif" alt="The command palette opens orders-staging-env; the matrix's compare keys opens drift for orders, showing missing keys and a prod equals staging warning without any values" width="100%">

<kbd>⌘K</kbd> jumps to any secret, source or action. **Compare keys** lines up a service's
environments and shows which keys are missing or differ, and when prod matches staging, by
fingerprint: no value is ever shown.

### And a lot more

| Feature | What it does |
| --- | --- |
| **Versions** | View, diff and restore any earlier version. |
| **Pin and compare** | Keep one secret open and compare others against it. |
| **Watch** | Get told when a secret you care about changes. |
| **Favourites and recents** | The secrets you use most, a click away. |
| **Mac app** | Native menus, a Touch ID lock (<kbd>⌘L</kbd>), and a window that stays out of screenshots and screen sharing. |
| **Browser version** | The same app in your browser, signed in with a passkey; also as a Docker image. |
| **Two looks** | Native and terminal skins, with themes including the four Catppuccin flavours. |
| **Audit log** | An optional record of every change, without the values. |
| **Keyboard first** | <kbd>⌘K</kbd> palette, <kbd>/</kbd> to filter, <kbd>?</kbd> for every shortcut. |

## Built to keep secrets secret

It runs on your computer and talks only to Google Cloud, through Google's own
[berglas](https://github.com/GoogleCloudPlatform/berglas) library. Values stay hidden until you
ask, are never written to logs, and comparing environments compares fingerprints, not values.
The mac app opens no network port at all. The details, including the known limits, are in
**[SECURITY.md](SECURITY.md)**.

## Permissions

berglas-ui can do exactly what your Google account can, and nothing more. The usual IAM roles:

| To | Cloud Storage + KMS (`berglas://`) | Secret Manager (`sm://`) |
| --- | --- | --- |
| list and read secrets | `roles/storage.objectViewer` on the bucket, `roles/cloudkms.cryptoKeyDecrypter` on the key | `roles/secretmanager.viewer` and `roles/secretmanager.secretAccessor` |
| change them | `roles/storage.objectAdmin` on the bucket, `roles/cloudkms.cryptoKeyEncrypterDecrypter` on the key | `roles/secretmanager.secretVersionAdder` |
| create and delete them | the same | `roles/secretmanager.admin` |

To act as a service account instead, see [credentials](docs/REFERENCE.md#credentials).

## Learn more

- **[User guide](docs/GUIDE.md)**: everything the app does, in plain language: editing,
  comparing, versions, settings, shortcuts and troubleshooting
- **[Reference](docs/REFERENCE.md)**: install, credentials, the config file, building the mac
  app, the security model and the API
- **[Security](SECURITY.md)**: how the app protects your secrets, and how to report a
  vulnerability

## License

[Apache License 2.0](LICENSE)
