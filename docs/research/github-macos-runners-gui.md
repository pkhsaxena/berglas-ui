# Running the in-window self-test on GitHub-hosted macOS runners

Research date: 2026-12-25. Sources pinned where possible:

- actions/runner-images at commit `f389ecf` (2026-12-24).
- WebKit at commit `e78aeba`.
- electron/electron at commit `54b8578`.
- wailsapp/wails at commit `d2b62f9`.

"RI" below means actions/runner-images.

## Summary of verdicts

| # | Question | Verdict | Confidence |
|---|---|---|---|
| 1 | Jobs run in a logged-in GUI (Aqua) session with WindowServer | **Yes.** Auto-login is on, the screen is not locked at login, and system, display and disk sleep are off. Screensaver: **unknown**. | High (screensaver: low) |
| 2a | A WKWebView can load a page and run JS | **Yes** | High |
| 2b | The page's timers run at full speed | **Probably yes**, if the window is on screen and not covered. Nobody has published a measurement. | Medium |
| 2c | Display and resolution | **A virtual display exists.** Its resolution is not documented and can differ between jobs. | High that it exists; low on the size |
| 3a | A process can write and then read the general NSPasteboard | **Yes** | High |
| 3b | macOS pasteboard privacy alert fires on the runner | **No** on macOS 15 and 26 by default: Apple documents it as an opt-in developer preview. The image pre-approves nothing for the pasteboard. | Medium-high |
| 4 | UNUserNotificationCenter authorization prompts or hangs | **Unknown.** The image unloads the Notification Center UI agent and the push daemon. | Low |
| 5 | Known GUI failure modes | **Yes, several.** Pop-ups that steal focus, TCC identity problems, a WebKit drawing bug on macOS 26 arm64, and an icon-service hang on macOS 26 Intel. | High |
| 6 | Other projects run GUI or WebKit tests on hosted macOS runners | **Yes.** Wails v3 (WKWebView plus clipboard), Electron, Eclipse SWT, Mozilla. | High |
| 7 | Recommendations | Use `macos-26` (arm64), pinned rather than `macos-latest`. Keep AlwaysOnTop. Dismiss pop-ups first. Capture a `screencapture -x` screenshot on failure. Set a job timeout. | Medium |

## 1. GUI session, auto-login, lock, sleep

**Verdict: yes (high confidence). Screensaver: unknown.**

GitHub's own docs do not say that jobs run in a GUI session. The [GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) lists labels and hardware only. The evidence comes from RI's image scripts and from projects that run GUI tests there.

- **Auto-login is configured.** [`configure-autologin.sh` lines 11–12](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-autologin.sh#L11-L12) writes `kcpassword` and sets `autoLoginUser`. It also sets `autoLoginUserScreenLocked -bool false`, so the session is not locked at login. A second copy of this logic is in [`setAutoLogin.sh`](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/assets/bootstrap-provisioner/setAutoLogin.sh).
- **Every current macOS template runs it.** This covers macOS 14, 15 and 26, both Intel and arm64, plus xcode-27. Each template runs `configure-autologin.sh`, `configure-machine.sh`, `configure-windows.sh` and `configure-system.sh`. See for example [`macOS-26.arm64.anka.pkr.hcl` lines 177–207](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/templates/macOS-26.arm64.anka.pkr.hcl#L177-L207).
- **Sleep is off.** [`configure-machine.sh` line 17](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-machine.sh#L17) runs `pmset -a sleep 0 disksleep 0 displaysleep 0`. This came from [PR #13475](https://github.com/actions/runner-images/pull/13475), merged 2025-12-23. Line 20 of the same file turns off App Nap system-wide (`NSAppSleepDisabled`).
- **The image assumes a live desktop.** Some examples:
  - [`configure-system.sh`](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-system.sh) sets a solid wallpaper through Finder. It closes Finder windows "because they can interfere with UI tests". It also turns on Reduce Motion and Reduce Transparency.
  - [`configure-windows.sh`](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-windows.sh) fails the image build if any window is open after a reboot. NotificationCenter windows are the exception.
  - `configure-machine.sh` enables `automationmodetool` without authentication (for XCUITest). It also boots Terminal out of `gui/501`.
- **Maintainers test on-screen pop-ups during jobs.** [PR #14489](https://github.com/actions/runner-images/pull/14489) was tested on macos-15-intel, macos-15 and macos-26. Its description says "popup appears without it, gone with it". Pop-ups on screen need a WindowServer session.
- **Screensaver.** No RI script sets `idleTime` or turns the screensaver off. I searched the whole `images/macos` tree for `screensaver`, `idleTime` and `caffeinate` and found nothing. I found no RI issue that reports the screensaver starting during a job. So it is not configured, and its effect is unknown.

## 2. WKWebView, timers, display

### 2a. Can a WKWebView load a page and run JS? Yes (high)

Wails v3's own CI does this on `macos-latest`:

- The [`build-and-test-v3.yml` step "Run tests (mac, purego)", lines 282–293](https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/.github/workflows/build-and-test-v3.yml#L282-L293) builds [`v3/tests/purego`](https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/v3/tests/purego/main.go) and runs it. This is a probe that opens a `WebviewWindow`.
- In merge-queue run 51569048332 (job 159383905866, 2026-12-24), the runner image was `macos-26-arm64` version `20261215.0569.1`, on macOS 26.7.3. The probe printed `PASS: assets, binary POST, JavaScript bridge, request cancellation, clipboard, zoom, menus, screens, windows`. Its internal timeouts are 5–45 s, and it finished in about 6.5 s.
- I read this log with `gh run view --log`. The probe is a bare binary, not a `.app`.

### 2b. Are timers at full speed? Probably, if the window is visible (medium)

How WebKit decides, at commit `e78aeba`:

- **The throttle.** Hidden-page DOM timer throttling is on by default in Cocoa WebKit. See `HiddenPageDOMTimerThrottlingEnabled` in [`UnifiedWebPreferences.yaml` lines 3204–3214](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml#L3204-L3214). When it applies, timers align to `hiddenPageAlignmentInterval()`, which is **1 s**. See [`DOMTimer.h` line 54](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebCore/page/DOMTimer.h#L54). That matches the "about 1 per second" we measured locally.
- **When it applies.** [`Page::updateTimerThrottlingState`, `Page.cpp` lines 3479–3496](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebCore/page/Page.cpp#L3479-L3496) turns throttling on only when the page is `IsVisuallyIdle`.
- **What makes a page visually idle on macOS.** [`PageClientImplMac.mm` lines 211–268](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/mac/PageClientImplMac.mm#L211-L268) treats the page as visually idle in either of two cases:
  - The view is not visible. That means no window, a hidden view, `!window.isVisible`, or (with occlusion detection on) `occlusionState` without `NSWindowOcclusionStateVisible`.
  - WindowServer has told WebKit that the app's window modifications stopped. This uses private CGS notifications, registered in `WindowServerConnection.mm`.
- **What counts as visible.** Apple says a window is `.visible` when "at least part of the window is visible" ([NSWindow.OcclusionState.visible](https://developer.apple.com/documentation/appkit/nswindow/occlusionstate-swift.struct/visible)). So a window that is only partly covered still counts as visible.

What this means on the runner:

- The display does not sleep (section 1). Auto-login leaves the screen unlocked. RI makes sure no windows are open in the image (section 1). AlwaysOnTop keeps other app windows from covering ours.
- Under those conditions, the window should count as visible and timers should not be throttled.
- I found **no published measurement** of WKWebView timer rates on these runners. I also found no RI issue about occlusion or `visibilityState` on macOS.
- One related report: in [RI #15474](https://github.com/actions/runner-images/issues/15474), a Safari page on macos-26 arm64 reported `document.visibilityState` as `visible` and `document.hasFocus()` as true. The drawing bug in that issue is a separate problem.

Escape hatches in WebKit (private SPI, so use them only as a fallback):

- `WKWebView._windowOcclusionDetectionEnabled`: [`WKWebViewPrivate.h` line 982](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/API/Cocoa/WKWebViewPrivate.h#L982). Default `true`: see [`WebViewImpl.h` line 1040](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/mac/WebViewImpl.h#L1040). Setting it to false makes WebKit ignore occlusion and the WindowServer "modifications stopped" signal. It still checks `window.isVisible`.
- `WKPreferences._hiddenPageDOMTimerThrottlingEnabled`: [`WKPreferencesPrivate.h` line 102](https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/API/Cocoa/WKPreferencesPrivate.h#L102). Setting it to false turns off the 1 s alignment completely.

### 2c. Display and resolution (exists: high; size: low)

- **The runners are VMs.** GitHub's docs say "Nested-virtualization is not supported due to the limitation of Apple's Virtualization Framework" ([runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)). The RI templates use the Anka builder.
- **They have a virtual GPU and display.** [RI #14751](https://github.com/actions/runner-images/issues/14751) reports an "Apple Paravirtualized Graphics Device" (64 MB, Metal 2) on the macOS 26 Intel image. The Wails probe's `screens` check passed on macos-26 arm64 (2a), so `NSScreen` exists there.
- **The resolution is not documented and has varied.** A maintainer wrote "we don't have much control over the screen resolution on virtual machines" ([RI #9345 comment](https://github.com/actions/runner-images/issues/9345#issuecomment-1981190579)). The same issue reported different screen sizes between jobs in one run (macOS 12).
- **It can be changed on Anka machines.** The same comment shows an Anka add-on, `/Library/Application Support/Veertu/Anka/addons/change_res 1440x900x32@30`. The maintainer advises using "the minimum required screen size". Older VMware machines used `vmware-resolutionSet` ([RI #393](https://github.com/actions/runner-images/issues/393), [RI #5960](https://github.com/actions/runner-images/issues/5960)).
- **One data point for macos-15 arm64:** the full-screen screenshot attached to [RI #14161](https://github.com/actions/runner-images/issues/14161) is 1024×768. This is weak evidence. A trial run should print `system_profiler SPDisplaysDataType`.

## 3. NSPasteboard

### 3a. Read and write: yes (high)

- **Wails' probe does a clipboard round trip on the runner.** [`main.go` lines 73–76](https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/v3/tests/purego/main.go#L73-L76) calls `app.Clipboard.SetText` and then `Text()`, and exits 1 if they differ.
- **That is the general pasteboard.** Wails' darwin clipboard uses `[NSPasteboard generalPasteboard]`, `clearContents`, `setString:forType:` and `stringForType:` (`v3/pkg/application/clipboard_darwin.go`).
- **It passed** on macos-26-arm64 `20261215.0569.1` (2a). This is the same pattern as our self-test: the app reads back what it wrote.

### 3b. Privacy alert: not active by default on macOS 15 or 26 (medium-high)

- **Apple calls it "upcoming".** Apple's [AppKit updates, April 2025, "macOS pasteboard privacy"](https://developer.apple.com/documentation/updates/appkit) says the feature "alerts a person using a device when your app programmatically reads the general pasteboard". The alert shows only when the read was not caused by input on a paste-related UI element.
- **It is opt-in.** You turn it on per app with `defaults write <bundle_id> EnablePasteboardPrivacyDeveloperPreview -bool yes`.
- **The new APIs.** [`NSPasteboard.AccessBehavior`](https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-swift.enum) and [`accessBehavior`](https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-86972) arrived in macOS 15.4. The [`.default` case](https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-swift.enum/default) says the general pasteboard defaults to "ask upon programmatic access". It moves to `.ask` after the first alert. [`detectedPatterns(for:)`](https://developer.apple.com/documentation/appkit/nspasteboard/detectedpatterns(for:)) inspects the pasteboard without triggering an alert.
- **Reading your own writes.** Apple's docs do not exempt it.
- **No release note turns it on by default.** The macOS 26, 26.2 and 27 release notes have no paragraph about the pasteboard.
- **Third-party reports agree.** A report quoted on [mjtsai.com](https://mjtsai.com/blog/2025/05/12/pasteboard-privacy-preview-in-macos-15-4/) says it is absent in macOS 26 unless the defaults flag is set. That is a secondary source.
- **The runner image does not touch it.** RI pre-approves nothing for the pasteboard: [`configure-tccdb-macos.sh`](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-tccdb-macos.sh) has no pasteboard entry. Pasteboard access is controlled by AppKit's access behavior, not by a TCC service in that file.
- **Risk.** If a future macOS release turns the alert on, the self-test's programmatic read would show a modal alert. The Wails probe passing on macOS 26.7.3 shows no blocking alert today.

## 4. Notifications (UNUserNotificationCenter)

**Verdict: unknown (low). It matters little, because the self-test records notifications and does not post them.**

- **Apple's docs.** "The first time your app calls the method, the system prompts the person" ([requestAuthorization](https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/requestauthorization(options:completionhandler:))). Nobody answers that prompt on a runner.
- **The image.** [`configure-system.sh` lines 27 and 34](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-system.sh#L27-L34) unloads `com.apple.notificationcenterui` (the Notification Center UI agent) and `com.apple.apsd` (Apple Push).
- **What is missing.** I found no RI issue or Apple doc that says whether the completion handler returns, or how long it takes, when the UI agent is not running.
- **Advice.** Keep the self-test path from calling `requestAuthorization` at all.

## 5. Known failure modes

| Failure | Images | Status | Source |
|---|---|---|---|
| "Setup Assistant" analytics prompt on screen. It steals focus and breaks focus-dependent tests (Electron, Eclipse SWT, Firefox). | macOS 15 arm64, `20260520.0085.1` | Fixed in `20260527.0100.1` | [#14161](https://github.com/actions/runner-images/issues/14161), [#14166](https://github.com/actions/runner-images/issues/14166) |
| "… is requesting to bypass the system private window picker" screen-capture alert. It steals focus when anything captures the screen with legacy APIs. | macOS 15, 15 arm64, 26 (reported on `20260720`) | Fixed by pre-seeding replayd approvals for `/opt/hca/hosted-compute-agent` ([PR #14489](https://github.com/actions/runner-images/pull/14489), merged 2026-08-03; asserted in [System.Tests.ps1](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/tests/System.Tests.ps1#L39-L46)) | [#14474](https://github.com/actions/runner-images/issues/14474) |
| Safari/WebKit **draws no page content**. Every WebContent IOSurface allocation fails ("likely sandbox violation"). DOM, layout, JS and `visibilityState` are fine. | macOS 26 arm64, `20261111.635` | **Open** | [#15474](https://github.com/actions/runner-images/issues/15474) |
| `iconservicesagent` crash-loops on a Metal assertion. Any `NSWorkspace` file-type icon request hangs forever, and so do Qt apps when they first focus a window. | macOS 26 **Intel** (`20260824.0517.1`); reported as not happening on arm64 | **Open**. Workaround: `launchctl bootout`/`disable gui/$UID/com.apple.iconservices.iconservicesagent` | [#14751](https://github.com/actions/runner-images/issues/14751) |
| Intermittent failures writing `TCC.db` with sqlite3 | macOS 15 | Closed | [#14566](https://github.com/actions/runner-images/issues/14566) |
| Screenshots miss app windows when Screen Recording is not granted to the right process | macOS 13 | Closed (TCC rules fixed) | [#8951](https://github.com/actions/runner-images/issues/8951), [#8782](https://github.com/actions/runner-images/issues/8782) |
| Screen size differs between jobs | macOS 12 (VMware and Anka mix) | Closed, "not much control" | [#9345](https://github.com/actions/runner-images/issues/9345) |
| On some hosts, tccd gives the job an invalid code identity for the agent, so screen capture, posting events and Accessibility are all denied | Hosted macOS (Electron does not name the image) | Electron's own preflight script; not an RI issue | [electron `check-macos-tcc.sh`](https://github.com/electron/electron/blob/54b8578b4db6f629df14f2ee884235863ef710c8/script/actions/check-macos-tcc.sh) |
| AppKit's "unexpectedly quit while reopening windows" modal blocks launch after the app was killed in an earlier test | Hosted macOS | Electron sets `ApplePersistenceIgnoreState YES` | [electron workflow lines 197–205](https://github.com/electron/electron/blob/54b8578b4db6f629df14f2ee884235863ef710c8/.github/workflows/pipeline-segment-electron-test.yml#L197-L205) |

- **Not found:** RI issues about WindowServer being unavailable, the screen locking, or the screensaver or display sleep starting during long jobs. I searched issues for "WindowServer", "screensaver" and "screen lock", and none were relevant.
- **Display sleep is ruled out** since `pmset displaysleep 0` (December 2025).
- **macos-14 is gone.** It no longer appears in RI's [README image table](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/README.md). The current labels are `macos-15`, `macos-26` = `macos-latest` (arm64), `macos-15-intel` and `macos-26-intel`.

## 6. Other projects running GUI or WebKit tests on hosted macOS runners

- **Wails v3** ([`build-and-test-v3.yml`](https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/.github/workflows/build-and-test-v3.yml)).
  - Runs on `macos-latest`.
  - Runs a native probe ([`v3/tests/purego/main.go`](https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/v3/tests/purego/main.go)) that opens WKWebView windows and exercises the JS bridge, clipboard, menus, screens and hidden windows.
  - No special setup steps, no xvfb-style wrapper. This is the closest match to berglas-ui: same framework, same pasteboard calls.
- **Electron** ([`pipeline-segment-electron-test.yml`](https://github.com/electron/electron/blob/54b8578b4db6f629df14f2ee884235863ef710c8/.github/workflows/pipeline-segment-electron-test.yml); `test-runs-on: macos-15` and `macos-15-large` in `build.yml`). It runs its full GUI spec suite. Its macOS setup:
  - adds TCC rows for `/bin/bash` and `hosted-compute-agent`;
  - turns off the crash-reporter dialog;
  - kills "Setup Assistant";
  - sets `ApplePersistenceIgnoreState`;
  - pre-seeds the replayd screen-capture approvals;
  - runs a TCC preflight;
  - takes a `screencapture -x` screenshot on failure (lines 612–626).
- **Eclipse SWT** ([`maven.yml` lines 114–133](https://github.com/eclipse-platform/eclipse.platform.swt/blob/master/.github/workflows/maven.yml), which calls `build.yml`). It runs the SWT JUnit suite (`AllTests` = `AllNonBrowserTests` + `AllBrowserTests`) on `macos-latest` and `macos-15-intel`, with no display wrapper.
- **Mozilla fx-desktop-qa-automation** ([`main.yml`](https://github.com/mozilla/fx-desktop-qa-automation/blob/3f5b574ef1d565b97743975334579704d70d53ff/.github/workflows/main.yml#L410)). It has a `runs-on: macos-26` job with a step "Run Tests in MacOS (Headed)", using Selenium with Firefox.

## 7. Recommendations for our job

1. **Runner label.**
   - Use `runs-on: macos-26` (arm64). It is what `macos-latest` points to today, and it is the image where the Wails probe passes.
   - Pin it rather than using `macos-latest`, so the image doesn't change under you ([RI README, "-latest" migration](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/README.md)).
   - Avoid `macos-26-intel` because of the icon-service hang (#14751).
   - `macos-15` (arm64) is a reasonable second leg.
2. **Keep the window AlwaysOnTop.** It guards against the throttle described in 2b if any pop-up or window appears. Occlusion only throttles when *no part* of the window is visible. Even so, a full-screen alert above our level could cover it.
3. **Setup steps before launching the app.** These are copied from Electron's proven list. All of them are cheap and none of them is a security change:
   - `sudo su root -c "killall 'Setup Assistant'" || true`
   - `defaults write com.apple.CrashReporter DialogType server`
   - `defaults write <our bundle id> ApplePersistenceIgnoreState YES`
   - Optionally `caffeinate -dimsu -w $$ &` or `caffeinate -d -i -u <app>`. Per `man caffeinate`, `-d` stops display sleep, `-i` stops idle sleep, and `-u` declares the user active. This is belt and braces, because `pmset` already turns sleep off and the screensaver is unknown.
4. **Log the environment at the start**, so a failure can be diagnosed:
   - `sw_vers`
   - `system_profiler SPDisplaysDataType` (resolution)
   - `pmset -g`
   - `defaults -currentHost read com.apple.screensaver idleTime || true`
5. **Screenshot on failure.**
   - Run `screencapture -x "$RUNNER_TEMP/selftest.png"` in a step with `if: failure() || cancelled()`, then upload it with `actions/upload-artifact`. Electron does exactly this.
   - **Screen Recording permission is granted already.** TCC checks the responsible process, which is the runner agent (Electron's `check-macos-tcc.sh` explains this). RI grants `kTCCServiceScreenCapture` to `/opt/hca/hosted-compute-agent` and `/bin/bash` ([`configure-tccdb-macos.sh` lines 37–39, 84–88](https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-tccdb-macos.sh#L37-L39)). It also pre-seeds the replayd approval (PR #14489).
   - Expect a blank web area if #15474 hits WKWebView too.
   - **Better: have the app write its own report on failure.** Write the JS step log to a file that the workflow uploads. A screenshot alone is weak evidence.
6. **Timeouts.**
   - The app has its own 300 s limit. Give the step `timeout-minutes: 8` and the job `timeout-minutes: 20`. The default job timeout is 360 minutes and the step maximum is 360 ([workflow syntax](https://github.com/github/docs/blob/main/content/actions/reference/workflows-and-actions/workflow-syntax.md)).
   - **Use run time as a throttling alarm.** Have the self-test print its total run time. A run near 280 s instead of about 50 s means the page was throttled.
7. **Fallback if timers are throttled.** Set `_windowOcclusionDetectionEnabled = NO` on the WKWebView, or set `WKPreferences._hiddenPageDOMTimerThrottlingEnabled = NO`. Both are private SPI, so do it only in self-test mode (2b).
8. **Pasteboard.** No setup is needed today. Do not set `EnablePasteboardPrivacyDeveloperPreview` for our bundle ID on the runner.

## Open questions / what only a trial run can settle

- The real resolution on `macos-26` and `macos-15` arm64 today, and whether Anka `change_res` exists there.
- Whether WKWebView timers actually run at full speed. Measure it: have the self-test log the real time of a `setTimeout(…, 50)` loop, and log `document.visibilityState`.
- Whether the WebKit IOSurface bug (#15474) also affects a WKWebView in our app on the current image. It affects drawing, not JS, so the self-test should still pass, but screenshots may be blank.
- Whether the screensaver starts on a long job. It is not configured either way, and our run is about 1 minute, so it is unlikely to matter.
- Whether any code path in the app calls `UNUserNotificationCenter.requestAuthorization` during the self-test, and what happens if it does.
- Whether launching from the shell gives the app the same responsible process as Electron and Wails see. That matters only for screen capture, not for our test.
- Whether macOS 27 (`xcode-27` image) turns pasteboard privacy on by default. Apple has not said.

## Sources used

GitHub docs

- https://docs.github.com/en/actions/reference/runners/github-hosted-runners
- https://github.com/github/docs/blob/main/content/actions/reference/workflows-and-actions/workflow-syntax.md

actions/runner-images (commit f389ecf)

- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/README.md
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-autologin.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/assets/bootstrap-provisioner/setAutoLogin.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-machine.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-system.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-windows.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/build/configure-tccdb-macos.sh
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/scripts/tests/System.Tests.ps1
- https://github.com/actions/runner-images/blob/f389ecfaff086fbae2f97064f17f97e90dc1b8e7/images/macos/templates/macOS-26.arm64.anka.pkr.hcl
- PRs: https://github.com/actions/runner-images/pull/13475, https://github.com/actions/runner-images/pull/14489
- Issues: #393, #5960, #8782, #8951, #9345, #14161, #14166, #14474, #14566, #14751, #15474 (all at https://github.com/actions/runner-images/issues/<n>)

WebKit (commit e78aeba)

- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebCore/page/Page.cpp
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebCore/page/DOMTimer.h
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/mac/PageClientImplMac.mm
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/mac/WebViewImpl.h
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/mac/WindowServerConnection.mm
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/API/Cocoa/WKWebViewPrivate.h
- https://github.com/WebKit/WebKit/blob/e78aeba349ea7ab5efc5ab171d88b6d4e17fe167/Source/WebKit/UIProcess/API/Cocoa/WKPreferencesPrivate.h

Apple developer documentation

- https://developer.apple.com/documentation/updates/appkit (April 2025, "macOS pasteboard privacy")
- https://developer.apple.com/documentation/appkit/nspasteboard
- https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-swift.enum (and its `default`, `ask`, `alwaysAllow` and `alwaysDeny` pages)
- https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-86972
- https://developer.apple.com/documentation/appkit/nspasteboard/detectedpatterns(for:)
- https://developer.apple.com/documentation/appkit/nswindow/occlusionstate-swift.property
- https://developer.apple.com/documentation/appkit/nswindow/occlusionstate-swift.struct/visible
- https://developer.apple.com/documentation/appkit/nsapplication/occlusionstate-swift.property
- https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/requestauthorization(options:completionhandler:)
- https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications
- macOS 15.4, 26, 26.2 and 27 release notes (https://developer.apple.com/documentation/macos-release-notes); searched, with no pasteboard entry found
- `man caffeinate` and `man screencapture` (local macOS manual pages)

Project workflows

- https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/.github/workflows/build-and-test-v3.yml
- https://github.com/wailsapp/wails/blob/d2b62f97cdadc1b4ed15dd63defbbec4853eff14/v3/tests/purego/main.go
- Wails run log: https://github.com/wailsapp/wails/actions/runs/51569048332 (job 159383905866)
- https://github.com/electron/electron/blob/54b8578b4db6f629df14f2ee884235863ef710c8/.github/workflows/pipeline-segment-electron-test.yml
- https://github.com/electron/electron/blob/54b8578b4db6f629df14f2ee884235863ef710c8/script/actions/check-macos-tcc.sh
- https://github.com/eclipse-platform/eclipse.platform.swt/blob/master/.github/workflows/maven.yml
- https://github.com/mozilla/fx-desktop-qa-automation/blob/3f5b574ef1d565b97743975334579704d70d53ff/.github/workflows/main.yml

Secondary (pointer only, not relied on)

- https://mjtsai.com/blog/2025/05/12/pasteboard-privacy-preview-in-macos-15-4/
