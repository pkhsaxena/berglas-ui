# berglas-ui

An unofficial desktop and web UI for [berglas](https://github.com/GoogleCloudPlatform/berglas)
secrets, on both of its backends: Cloud Storage + KMS (`berglas://`) and Secret Manager (`sm://`).
Browse, read, compare and change your team's secrets, with guard rails that make mistakes hard.

> Not an official Google project, and not affiliated with or endorsed by Google.

<p>
  <img src="docs/screenshots/native-prod.png" alt="The native skin on demo data: a production secret under a red banner, with the service by environment matrix and the overview beside it" width="49%">
  <img src="docs/screenshots/terminal-drift.png" alt="The terminal skin on demo data: one service's keys compared across dev, staging and prod, with missing keys and a prod equals staging check" width="49%">
</p>

## Features

- **One window for all your secrets**: buckets (Storage + KMS) and projects (Secret Manager),
  grouped by service, with dev / staging / prod in their own colours
- **Hidden until you ask**: reveal a value with a click; it hides itself again, and copies are
  wiped from the clipboard
- **`.env` secrets as a table**: filter keys and values, copy one key, or copy them all as shell
  `export` lines
- **Edit with a review step**: change keys one by one or paste `KEY=value` lines, see exactly what
  will change, and nothing is written until you save
- **Never overwrite a teammate**: a save is refused if someone saved in between
- **Versions**: view, diff and restore any earlier version
- **Compare environments**: a service × environment matrix, and key drift that shows which keys
  are missing or differ, without ever showing a value
- **Pin and compare**: keep one secret open and compare others against it
- **Protected names**: saving or deleting `*-prod-*` (or any pattern you pick) needs the word
  `confirm` typed
- **Fast to get around**: ⌘K command palette, favourites, recents, watch a secret for changes
- **Mac app**: native menus, Touch ID lock, hidden from screenshots and screen sharing
- **Two looks**: native and terminal skins, with themes including the four Catppuccin flavours

## Built to keep secrets secret

**It runs on your computer and talks only to Google Cloud.** There's no berglas-ui account, no
server in between, no analytics and no telemetry. It signs in with your own Google login, so
it can see and change exactly what your account already can, and nothing more. Secrets are read
and written by Google's own [berglas](https://github.com/GoogleCloudPlatform/berglas) library.

**Values stay out of sight.**
- Nothing is shown until you click **Reveal**, and it hides again on its own after a minute.
- Anything you copy is wiped from the clipboard after 30 seconds. In the mac app it's also
  kept out of clipboard managers' history and off your other devices.
- Comparing environments never puts a value on screen: the app compares fingerprints of the
  values instead.
- Values are never written to logs.

**Mistakes are hard to make.**
- Every change shows you exactly what will be saved before anything is written.
- Production secrets sit under a red banner.
- Names you protect (say `*-prod-*`) need the word `confirm` typed before a save or delete.
- A save never overwrites a change a teammate made in the meantime.
- An optional audit log keeps a record of every change, without the values.

**The mac app goes further.**
- It opens no network port at all: the window and the app run as one program, so nothing else
  on your Mac can talk to it.
- It stays out of screenshots, recordings and screen sharing.
- It can lock itself when you step away; Touch ID unlocks it.

The details, including the known limits, are in **[SECURITY.md](SECURITY.md)**.

## See it in action

**Reveal a secret, filter its keys, copy one**

<img src="docs/screenshots/reveal.gif" alt="Opening a production .env secret, revealing it, filtering its keys to LOG_LEVEL and copying it; the clipboard clears in 30 seconds" width="100%">

**Edit, review the change, type `confirm` for a protected secret, save**

<img src="docs/screenshots/edit.gif" alt="Editing a protected production secret: changing LOG_LEVEL, adding FEATURE_REFUNDS, reviewing the diff of one added and one changed key; Save to production stays disabled until confirm is typed, then a new version is saved" width="100%">

**A teammate saved first: your save is refused, then your change is reapplied on top of theirs**

<img src="docs/screenshots/conflict.gif" alt="Changing TIMEOUT_MS while a teammate saves a new QUEUE_URL; the save is refused, Reapply my changes to the latest shows only TIMEOUT_MS, and the saved secret has both changes" width="100%">

**Jump with ⌘K, then compare a service across environments**

<img src="docs/screenshots/compare.gif" alt="The command palette opens orders-staging-env; the matrix's compare keys opens drift for orders, showing missing keys and a prod equals staging warning without any values" width="100%">

## Getting started

1. **Sign in to Google once** (berglas-ui uses your own login, so you only see what your
   account can see):

   ```bash
   gcloud auth application-default login
   ```

2. **Install it.** One command, on macOS or Linux:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh
   ```

   It asks what to install: the mac app, the mac app built from source, the command line
   version (which opens in your browser), or the Docker image. Then it shows a summary and
   waits for your yes. Every download is checked against the release's checksums, and nothing
   runs with `sudo`. To answer ahead, add options after `sh -s --`, for example
   `| sh -s -- --docker`; `--help` lists them.

3. **Add your sources.** On first run a setup guide asks for your buckets and projects, checks
   each one is reachable, and suggests how their names group and which ones to protect.

<p align="center"><img src="docs/screenshots/native-setup.png" alt="The setup guide's first step: a bucket marked reachable, with suggestions for how its secret names group" width="70%"></p>

**Want to look around first?** Demo mode fills the app with made-up secrets; nothing reaches
Google Cloud:

```bash
berglas-ui -demo -open          # the command line version
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh -s -- --docker --demo
```

**Rather keep it running in the background?** Run the browser version in Docker, bookmark it,
and sign in with a passkey (Touch ID, Windows Hello or your phone). Locking signs the browser
out until the passkey unlocks it again:

```bash
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh -s -- --docker
```

It prints a one-time link to register your passkey (`docker logs berglas-ui` shows it again).

<img src="docs/screenshots/passkey-lock.gif" alt="Registering a passkey with Touch ID in Firefox, locking berglas-ui from the Command K menu, and unlocking it with the passkey" width="100%">

Then open `http://berglas-ui.localhost:8080`. The details are in the
[reference](docs/REFERENCE.md#run).

## Learn more

- **[User guide](docs/GUIDE.md)**: everything the app does, in plain language: editing,
  comparing, versions, settings, shortcuts and troubleshooting
- **[Reference](docs/REFERENCE.md)**: install, credentials, the config file, building the mac
  app, the security model and the API
- **[Security](SECURITY.md)**: how the app protects your secrets, and how to report a
  vulnerability

## License

[Apache License 2.0](LICENSE)
