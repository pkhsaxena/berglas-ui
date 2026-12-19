# berglas-ui user guide

Everything the app does, in plain language. Back to the [README](../README.md); for install,
credentials, the config file, building the mac app, the security model and the API, see the
[reference](REFERENCE.md).

berglas-ui is a window onto your team's secrets: the API keys, passwords and `.env` files your
services use, stored with [berglas](https://github.com/GoogleCloudPlatform/berglas) in Google
Cloud. You can browse them, read them, compare them across environments and change them, with
guard rails that make mistakes hard.

It works with both places berglas keeps secrets:

- **Storage + KMS**: secrets in a Cloud Storage bucket, encrypted with a KMS key
- **Secret Manager**: secrets in a Google Cloud project

You only ever see what your own Google account is allowed to see.

**Contents**

1. [Getting started](#1-getting-started)
2. [The window at a glance](#2-the-window-at-a-glance)
3. [Finding a secret](#3-finding-a-secret)
4. [Reading a secret](#4-reading-a-secret)
5. [Versions and history](#5-versions-and-history)
6. [Changing secrets](#6-changing-secrets)
7. [Comparing secrets](#7-comparing-secrets)
8. [Keeping an eye on changes](#8-keeping-an-eye-on-changes)
9. [How the app keeps you safe](#9-how-the-app-keeps-you-safe)
10. [Settings](#10-settings)
11. [Working as another identity](#11-working-as-another-identity)
12. [Keyboard shortcuts](#12-keyboard-shortcuts)
13. [When something goes wrong](#13-when-something-goes-wrong)

---

## 1. Getting started

### Sign in to Google once

berglas-ui uses your own Google login. In a terminal, run this once per computer:

```bash
gcloud auth application-default login
```

### Open the app

- **Mac app:** open **berglas-ui.app**.
- **In a browser:** run berglas-ui from a terminal. It prints a link; open it, and your browser
  is connected for that session.

### Try it safely first (demo mode)

Demo mode fills the app with made-up secrets. Nothing reaches Google Cloud and nothing you do is
kept, so it's a good place to click around:

- Mac app: in a terminal, `BERGLAS_UI_DEMO=1 berglas-ui.app/Contents/MacOS/berglas-ui`
  (opening the app from Finder always uses your real secrets)
- Browser: start it with `-demo`

A banner at the top says when you're in demo mode.

### The setup guide

The first time you open the app with no sources, a short setup guide walks you through
three steps:

1. **Sources**: add the buckets and projects that hold your secrets. Add as many as you like,
   one per row, or paste a list (`berglas://my-bucket`, `sm://my-project`, or just the names).
   Each one is checked as you type: you'll see **✓ Reachable** and how many secrets it holds, or
   why it couldn't be read. The guide also suggests how the secret names group (for example
   `{service}-{env}-env`, which groups `orders-dev-env` and `orders-prod-env` under *orders*).
   Type any pattern in **Group names by** (a `{` closes itself, and **Tab** in the empty box fills
   in the example shown), or click it to pick a common one: each suggestion says how well it fits
   your names.
2. **Safety**: choose which secret names are **protected** (for example `*-prod-*`). The guide
   suggests patterns based on your names and shows how many secrets each would cover. You can
   also choose to lock the app when you're away, and keep an audit log.
3. **Review**: check everything, then **Save**. If you already had safety settings, the review
   lists each one you're changing (old → new) and marks the ones that would protect less.

You can skip the guide and add sources one at a time instead. To bring it back later, use
**Set up sources…** in the command palette (⌘K), **Add several at once…** in the sources pane, or
**Go → Set Up Sources…** in the Mac app's menu.

---

## 2. The window at a glance

- **Sources** (top left): your buckets and projects. Click one to open it. **+** adds another;
  **✕** removes it from the list (nothing in the cloud is deleted, and **Undo** puts it back).
- **Secrets** (left): everything in the open source, grouped by service, with each environment
  in its colour: **green** for dev, **amber** for staging, **red** for production.
- **The main area** (right): the open secret, with tabs for **Versions**, **Overview**,
  **Matrix** and **Drift**.
- **The header**: time zone, zoom, theme, skin, and **Settings**.
- **Hide the side bar** with the button at the left of the header, or **⌘B**, to give the secret
  the whole window. The same button or **⌘B** brings it back, and **/** shows it and puts you in
  the filter. The app remembers your choice.

The app comes in two looks, **native** (the default) and **terminal**, each with several themes.
Switch with **Skin** and **Theme** in the header.

**Zoom out** (header **Zoom** menu, or ⌘− in the Mac app) to give the layout more room. On a wide
window, the matrix and overview then get their own column beside the secret.

---

## 3. Finding a secret

- **Filter**: type in the box above the list, or press **/** from anywhere.
- **Favourites**: click **☆** on a secret to star it. Favourites stay at the top of the list.
- **Recent**: the last few secrets you opened sit above the list. Click the heading to fold it;
  **×** removes one.
- **Command palette (⌘K)**: one box to jump to any secret or source, or run an action (new secret,
  refresh, switch view, theme, settings and more). Type a few letters, pick with ↑↓, press Enter.
- **Find in the window (⌘F, Mac app)**: highlights matching text anywhere in the window. Hidden
  values are never matched.

---

## 4. Reading a secret

Click a secret to see its details: when it last changed, its version, its key, and where it lives.
Its value stays hidden until you ask for it.

- **Reveal** shows the value. It hides again by itself after a minute (you can change this), or
  when you press **Esc** or **Hide**. **Esc** also closes a **Compare with pinned…** diff.
- **`.env` secrets** open as a table of keys:
  - **Keys / Raw** switches between the table and the file as stored.
  - **Sorted / File order** sorts the table by section and key, or shows the file's own order.
    Only the view changes; the file itself is never reordered.
  - **Filter keys and values** narrows the table to what you type: a key, a value, a whole
    `KEY=value` line, or a few words from either (`log warn` finds `LOG_LEVEL=warn`).
- **Copying**:
  - **Copy** next to a key copies it as `KEY=value`.
  - **Copy value** copies the whole secret.
  - **Copy as export lines** copies every key as `export KEY='value'` lines, ready to paste into
    a terminal.
  - While a filter is on, **Copy N shown** copies just those keys.
  - Select several rows of the keys table (or one key and its value) and press ⌘C to copy them as
    `KEY=value` lines.
  - Everything you copy is wiped from the clipboard after 30 seconds (you can change this), as
    long as you haven't copied something else since.
- **Save to file…** writes the revealed version to a file, after asking you first.

**Production secrets** sit under a red banner, so you always know when you're looking at one.

---

## 5. Versions and history

The **Versions** tab lists every saved version, newest first.

- **View** shows an older version (it's marked as old).
- **Diff**: pick **a** and **b** on two versions, then **Diff a → b** to see what changed.
- **Restore this version…** (on an older version) opens the editor with that old value, ready to
  save as a new version. Nothing is lost: the newer versions stay in the history.
- **Someone else saved a new version?** It shows up when you come back to the window, or when
  you click the secret again. The secret list catches up at the same time.

---

## 6. Changing secrets

### Editing

1. Click **Edit…** (on production secrets it says **Edit production…**).
2. Change what you need. For `.env` secrets you can edit values one by one, rename a key (click
   its name, type, press Enter; Esc puts it back), **Remove** a key, or **Add key** (into a
   section of your choice). Keys that weren't in the secret before are tinted and tagged
   **new**; keys whose value you changed are tagged **changed**. The ones you add are listed last, under **Updates**, in A–Z order, so you can
   find them (saving still puts each one where you chose); keys you remove are listed there too,
   struck through, with **Restore** to put one back where it was. Long values wrap onto up to three
   lines instead of being cut off, and scroll inside their box beyond that; long key names wrap
   too, so they never squeeze the value column. Switch to **Raw** to edit the text directly.
   - **Paste `.env` lines** (say from a `.env.example`) anywhere in the table to add those keys
     at once; keys already there take the pasted value and are marked **changed**, and a note
     over the table says which keys were new or changed. Pasted into a value, it takes two or
     more lines; a single `a=b` stays the value.
   - **Values can span lines**, such as a PEM signing key: paste it into a value, or press
     Shift+Enter for a line break. The value is saved in double quotes, the way `.env` loaders
     read multi-line values.
3. Click **Review changes**. You'll see exactly what will change, with warnings for keys set
   twice or left empty.
4. Click **Save**. Nothing is written until you do.

For a **protected** secret, you type the word **confirm** before saving.

**Save unchanged…** writes the same value again as a new version. It's useful when something
watches a secret for new versions (for example a cluster that syncs secrets) and you need it to
pick the secret up again.

**If someone else saved first**, your save is refused instead of overwriting their work. You can
**Reapply my changes to the latest** (for `.env` secrets) or **Start over from the latest**.

**If you try to leave with unsaved changes**, by opening another secret, switching or adding a
source, following a link, opening the Drift view or switching skin, the app asks first. **Keep
editing** is the default. If you discard and the next step fails, your draft stays protected.

### Creating

Click **+** above the list (or **New secret** in ⌘K), fill in a name and a value, review, and
create. For a bucket, the KMS key can be filled in for you if you set one for that source.

**Drop a file** onto the window to use its contents. A box asks where it goes: the open secret is
offered first, and you can search for any other secret in the source. **New secret** sits just
under the search box (named after the file, or whatever you type; ⌘Enter picks it). You then land on the review screen showing exactly
what will change. Nothing is saved until you click **Save** (or **Create**), and **Back to edit**
lets you adjust it first.

**Duplicate…** at the top of an open secret (or **Duplicate this secret** in ⌘K) starts a new
secret from its current value, for example to copy a dev secret into staging. Pick the source it
goes to (any that takes writes) and its name, which starts as `<name>-copy`. A copy into the same
bucket starts with the original's KMS key; elsewhere, that source's own key. Only the current
value is copied, not the history, and nothing is created until you review it and click **Create**.

### Deleting

**Delete…** removes a secret and all of its history. You type the word **confirm** to go ahead.

---

## 7. Comparing secrets

### Pin and compare

**Pin** keeps a secret in its own pane while you open others. With something pinned:

- **Compare with pinned…** shows the differences between the pinned secret and the open one,
  without revealing either value.
- Revealing the open secret marks each key against the pin: **= same**, **≠ differs**,
  **≈ quotes** (same value, only the quotes differ), **+ only here**.
- In the editor, **Use pinned** copies a value across, and **Add all** brings over keys the
  pinned secret has and this one doesn't.

**Unpin** when you're done.

### Overview

A summary of the open source: how many secrets, how many changed recently, the latest change,
secrets untouched for a long time, the KMS keys used, and a list of recent changes.

### Matrix

Your services down the side, environments across the top (dev, staging, prod). Each cell shows how
long ago that secret last changed, or **–** if it doesn't exist. Click an environment to sort by
it, and click a cell to open that secret.

### Drift

Compares one service's keys across its environments: which keys are missing where, and which
values match. **No values are shown.** Instead, each distinct value gets a letter, so the same
letter means the same value. It also flags a production value that's the same as a non-production
one, which is often a copy-paste mistake.

Open it from the **Drift** tab, or **Compare keys** on a matrix row.

(Matrix and Drift appear for sources whose names follow a pattern like
`{service}-{env}-env`. The setup guide or Settings can set that pattern.)

---

## 8. Keeping an eye on changes

- **Watch**: click **Watch** on a secret, and the app checks it for new versions every few
  minutes. Changes made by someone else show under **Changed** above the list until you open
  them, and the Mac app sends a notification.
- **Copy link**: copies a `berglas-ui://` link that opens the Mac app straight at that secret.
  The link holds no value, so it's safe to share with teammates.

---

## 9. How the app keeps you safe

- **Hidden by default**: values appear only when you click **Reveal**, and hide again on a timer.
- **Clipboard clean-up**: anything you copy is wiped after a while. In the Mac app, copies are
  also marked private, so clipboard managers leave them out of their history, and they stay
  off your iPhone and other devices unless you allow **Universal Clipboard** in Settings.
- **Protected names**: saving, saving to a file and deleting need the word **confirm** typed.
- **Production banner**: production secrets are always marked in red.
- **Read-only**: a source, or the whole app, can refuse all changes. A form that is already open
  disables **Save**, **Create** and **Delete** and says why.
- **Review before every save**, and saves never overwrite someone else's newer change.
- **Drift never shows values**: it compares keys without decrypting anything into view.
- **Lock (Mac app)**: lock the app with **⌘L** (or **Go → Lock**), or have it lock itself after a while
  without use. Unlocking asks for Touch ID or your password. A half-finished edit is kept. On a
  Mac with neither, the lock only hides the screen, and the lock screen says so.
- **Hidden from screen sharing (Mac app)**: the window doesn't appear in screenshots, recordings
  or screen shares, unless you allow it in Settings.
- **Audit log** (optional): a record of every change and export (what and when, never the values).
  If a save works but something after it doesn't (the audit line, or copying a Storage secret's
  readers to the new version), a banner says so.

---

## 10. Settings

Open **Settings** from the header, with **⌘,**, or from ⌘K. Every setting is there, in sections
(Appearance, Safety, Sources, Identity, Cache and watch, About), with a search box at the top.

- Most settings apply the moment you change them.
- **Safety settings** (read-only, protected names, timers, the lock, screen sharing, Universal
  Clipboard, the audit log) are collected first. A bar lists what will change, and you confirm them all at once.
- A few settings need the app restarted; they say so.
- **About** shows where the settings file is, the version, a link to the source code on
  GitHub (also the folded corner at the header's top-right), and where to report an issue.
  **Copy diagnostics** copies a few lines to paste in an issue: the version, the system, and
  counts of your sources and settings, with the last error's kind. It names no bucket, project,
  secret or account, and leaves out error messages, which can name them.

Your settings are kept in one file, `~/.berglas-ui/config.yaml`, which the app writes for you.

---

## 11. Working as another identity

If your team uses service accounts, the app can act as one instead of you. Once they're listed
in your settings file, an **Act as** picker appears at the top of the window (and in ⌘K). Switching
reloads the list, since a different identity may see different secrets. The old identity's
secret names go away at once, even if the new list fails to load.

---

## 12. Keyboard shortcuts

Press **?** at any time to see them all. The main ones:

| Keys | What it does |
|---|---|
| ⌘K | Jump to a secret, source or action |
| ⌘, | Settings |
| / | Filter the secret list |
| ⌘B | Hide or show the side bar |
| ? | Show all shortcuts |
| Esc | Close a dialog, clear a filter, hide a revealed value or a compare diff |
| ↑ ↓, Enter | Move and pick in lists and menus |
| ⌘F, ⌘G | Find in the window, next match (Mac app) |
| ⌘L | Lock (Mac app) |
| ⌘= ⌘− ⌘0 | Zoom in, out, actual size (Mac app) |

On Windows and Linux, use Ctrl instead of ⌘.

---

## 13. When something goes wrong

- **"No usable Google credentials"**: run `gcloud auth application-default login`, then **Retry**.
- **A source shows an error, or no secrets**: your Google account probably lacks access to that
  bucket or project. Ask whoever manages it to grant you access.
- **Your save says "Not saved"** because someone saved a newer version while you were editing:
  reapply your changes to the latest, or start over from it.
- **"Couldn't check the clipboard"** (browser only): the browser didn't let the app read the
  clipboard, so the copied value wasn't wiped. Clear it yourself if it was sensitive.
- **The browser asks you to sign in**: click **Sign in with passkey**. A sign-in lasts 12 hours,
  and restarting berglas-ui signs everyone out.
- **No passkey is registered yet**: open the setup link berglas-ui printed when it started (in
  Docker: `docker logs berglas-ui`, or `docker compose -f docker/compose.yaml logs berglas-ui`
  if you started it with compose).
- **Lost every passkey**: delete `passkeys.json` next to your config file and restart berglas-ui.
  It prints a new setup link.
- **"Passkeys don't work at this address"**: open `http://berglas-ui.localhost:<port>`, not an
  IP address.
