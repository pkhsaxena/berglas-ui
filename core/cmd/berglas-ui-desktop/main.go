// Command berglas-ui-desktop runs the core and the ui in a native window
// (Wails v3): the web view hands requests to Go in-process, so there is no
// browser, no port and no launch token. Build the .app with
// scripts/build-mac.sh.
package main

import (
	"context"
	_ "embed"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/gcpauth"
	"berglas-ui/core/internal/secrets"
	"berglas-ui/core/internal/server"
	"berglas-ui/core/webui"
)

var version = "dev"

// Self-tests, for development only (BERGLAS_UI_SELFTEST):
//   - "full" drives the api through the web view; it writes and deletes
//     secrets, so it refuses to run without BERGLAS_UI_DEMO=1.
//   - "status" only asks the core whether google credentials work, as a
//     check that the app finds them when started from Finder.
//   - "layout" reports whether the page itself scrolls in the window.
//
//go:embed selftest.js
var selftestJS string

//go:embed selftest-status.js
var selftestStatusJS string

//go:embed selftest-layout.js
var selftestLayoutJS string

// selftestGuardJS runs before each self-test script: it keeps a person's
// clicks, keys and drags out of the window while the test drives it.
//
//go:embed selftest-guard.js
var selftestGuardJS string

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// loadRuntimeJS adds Wails' runtime to the page (the window runs it after
// every load, reloads included). Until the runtime reports in, Wails holds
// back everything sent with ExecJS: menu commands, links and self-tests.
const loadRuntimeJS = `if (!document.querySelector('script[data-wails-runtime]')) {
  const s = document.createElement('script')
  s.type = 'module'
  s.src = '/wails/runtime.js'
  s.dataset.wailsRuntime = ''
  document.head.appendChild(s)
}`

// shell is the app's side of server.Desktop.
type shell struct {
	app *application.App
	win *application.WebviewWindow
	// notes sends system notifications. It is not registered as a Wails
	// service: services are callable from the page, and a failed start
	// (no app bundle) would stop the app. It starts on first use instead.
	notes *notifications.NotificationService
	// universal says whether copies may reach other devices (allowUniversalClipboard), asked on every copy
	universal func() bool
	// opened records links instead of opening them, during a self-test
	opened *[]string
	// saveDir, during a self-test, takes saved files instead of a Save dialog
	saveDir string
	saved   string
	// authed counts self-test unlocks
	authed int

	mu sync.Mutex
	// ready is set once the page has loaded; links that arrive before wait in pending
	ready   bool
	pending []config.SecretRef
	// notified records watch notifications during a self-test (none are shown)
	notified []string

	// notifyMu is held while a notification is sent, which the first time
	// waits for the user to answer the permission prompt (minutes, maybe):
	// apart from mu, so links and the page loading don't wait with it
	notifyMu sync.Mutex
	// notify is the system notification state: 0 unknown, 1 allowed, -1 not available or refused
	notify int
	// notifyReady: the notification service is set up (once)
	notifyReady bool
}

// openLink takes a berglas-ui:// link from macOS and opens the secret it
// names, now or once the page has loaded.
func (s *shell) openLink(log *slog.Logger, raw string) {
	r, err := parseLink(raw)
	if err != nil {
		log.Warn("ignored link", "err", err)
		return
	}
	s.mu.Lock()
	if !s.ready {
		log.Info("link queued until the page loads", "name", r.Name)
		s.pending = append(s.pending, r)
		s.mu.Unlock()
		return
	}
	s.mu.Unlock()
	log.Info("link opened", "backend", r.Backend, "parent", r.Parent, "name", r.Name)
	s.win.UnMinimise()
	s.win.Show()
	s.win.ExecJS(linkJS(r))
}

// pageReady flushes links that arrived while the page was loading.
func (s *shell) pageReady() {
	s.mu.Lock()
	s.ready = true
	links := s.pending
	s.pending = nil
	s.mu.Unlock()
	for _, r := range links {
		s.win.ExecJS(linkJS(r))
	}
}

// watchChanged tells the page (it refreshes its watch marks) and shows a
// system notification. Permission is asked the first time one is needed.
func (s *shell) watchChanged(log *slog.Logger, c server.Change) {
	title := c.Name + " has a new version"
	body := "#" + c.Version + " in " + c.Parent
	if c.Deleted {
		title, body = c.Name+" was deleted", "in "+c.Parent
	}
	s.win.ExecJS("window.berglasUI && window.berglasUI.run('watchChanged')")
	s.mu.Lock()
	if s.saveDir != "" { // self-test: record instead of showing
		s.notified = append(s.notified, title)
		s.mu.Unlock()
		return
	}
	s.mu.Unlock()
	// not on the caller's time: the watch check (also "check now") would wait
	// for the permission prompt
	go s.notifyChange(log, "watch-"+c.Backend+"-"+c.Parent+"-"+c.Name, title, body)
}

// notifyChange shows a system notification, asking for permission the
// first time. A prompt left unanswered (it times out) is asked again next
// time; only a refusal, or no notifications at all, stops them.
func (s *shell) notifyChange(log *slog.Logger, id, title, body string) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	if s.notify == 0 && !s.notifyReady {
		if err := s.notes.ServiceStartup(s.app.Context(), application.ServiceOptions{}); err != nil {
			log.Warn("notifications unavailable", "err", err)
			s.notify = -1
			return
		}
		s.notifyReady = true
	}
	if s.notify == 0 {
		if ok, err := s.notes.RequestNotificationAuthorization(); err != nil {
			log.Warn("notification permission not answered; asked again next time", "err", err)
			return
		} else if !ok {
			log.Warn("notifications not allowed")
			s.notify = -1
		} else {
			s.notify = 1
		}
	}
	if s.notify != 1 {
		return
	}
	if err := s.notes.SendNotification(notifications.NotificationOptions{ID: id, Title: title, Body: body}); err != nil {
		log.Warn("notification failed", "err", err)
	}
}

// SetClipboard copies privately (clipboard_darwin.go): left out of clipboard
// managers' history, and kept on this Mac unless allowUniversalClipboard is on.
func (s *shell) SetClipboard(text string) error {
	return setClipboard(text, s.universal != nil && s.universal())
}

func (s *shell) ClipboardText() (string, error) { return clipboardText(), nil }

func (s *shell) OpenURL(u string) error {
	if s.opened != nil {
		*s.opened = append(*s.opened, u)
		return nil
	}
	return s.app.Browser.OpenURL(u)
}

func (s *shell) CanAuthenticate() bool { return s.saveDir != "" || canAuthenticate() }

// Authenticate asks for Touch ID or the login password. During a self-test
// nobody is there to answer, so it passes and is recorded instead.
func (s *shell) Authenticate(reason string) (bool, error) {
	if s.saveDir != "" {
		s.authed++
		return true, nil
	}
	return authenticate(reason)
}

func (s *shell) SaveFile(name string) (string, error) {
	if s.saveDir != "" {
		s.saved = filepath.Join(s.saveDir, name)
		return s.saved, nil
	}
	// a cancelled dialog gives "", as the core expects
	d := s.app.Dialog.SaveFile()
	d.SetOptions(&application.SaveFileDialogOptions{
		Title:                "Save the secret's value as plain text",
		Filename:             name,
		CanCreateDirectories: true,
		ShowHiddenFiles:      true,
		Window:               s.win,
	})
	return d.PromptForSingleSelection()
}

func run() error {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	// Run when the app ends. Wails v3 on macOS ends the process inside Quit
	// ([NSApp terminate:]) and Run doesn't return then, so deferred calls
	// would never run: these also run from PostShutdown (once either way).
	var cleanups []func()
	cleanup := func() {
		for _, f := range cleanups {
			f()
		}
		cleanups = nil
	}
	defer cleanup()
	demo := os.Getenv("BERGLAS_UI_DEMO") == "1"
	selftest := os.Getenv("BERGLAS_UI_SELFTEST")
	var testJS string
	switch selftest {
	case "":
	case "full", "1":
		if !demo {
			return fmt.Errorf("BERGLAS_UI_SELFTEST=full writes secrets; it only runs with BERGLAS_UI_DEMO=1")
		}
		testJS = selftestJS
	case "status":
		testJS = selftestStatusJS
	case "layout":
		testJS = selftestLayoutJS
	default:
		return fmt.Errorf("BERGLAS_UI_SELFTEST must be full, status or layout")
	}

	configPath := os.Getenv("BERGLAS_UI_CONFIG")
	switch {
	case configPath != "":
	case demo:
		// Demo mode never reads or writes your real config: zoom, theme and
		// source changes (the self-test makes them) go to a throwaway file.
		dir, err := os.MkdirTemp("", "berglas-ui-demo-")
		if err != nil {
			return fmt.Errorf("make a demo config: %w", err)
		}
		cleanups = append(cleanups, func() { _ = os.RemoveAll(dir) })
		configPath = filepath.Join(dir, "config.yaml")
		if err := os.WriteFile(configPath, []byte(demoConfig(testJS == selftestJS, os.Getenv("BERGLAS_UI_SKIN"))), 0o600); err != nil {
			return fmt.Errorf("write the demo config: %w", err)
		}
	default:
		p, err := config.DefaultPath()
		if err != nil {
			return fmt.Errorf("find config dir: %w", err)
		}
		configPath = p
	}
	cfg, err := config.Load(configPath)
	if err != nil {
		return err
	}
	creds := cfg.Get().Credentials
	auth := gcpauth.Auth{Impersonate: creds.ImpersonateServiceAccount, QuotaProject: creds.QuotaProject}
	// BERGLAS_UI_FAST_READ=0 makes every read go through the berglas library
	var store secrets.Store = &secrets.Service{Auth: auth, NoFastRead: os.Getenv("BERGLAS_UI_FAST_READ") == "0"}
	if demo {
		store = secrets.NewDemo()
	}
	ui := webui.FS()
	if ui == nil {
		return fmt.Errorf("ui not built — run: npm --prefix ui run build, then rebuild")
	}

	// The token is unused here: DesktopHandler does no token check.
	api := server.New("", store, cfg, ui, version, log)
	api.Demo = demo
	api.ThrowawayConfig = demo && os.Getenv("BERGLAS_UI_CONFIG") == ""
	api.Auth = auth
	sh := &shell{universal: func() bool { return cfg.Get().AllowUniversalClipboard }}
	if testJS != "" {
		sh.opened = &[]string{}
		dir, err := os.MkdirTemp("", "berglas-ui-selftest-save-")
		if err != nil {
			return err
		}
		cleanups = append(cleanups, func() { _ = os.RemoveAll(dir) })
		sh.saveDir = dir
	}
	handler := api.DesktopHandler(sh)

	// 1 once a self-test fails or times out: the process's exit code
	var exit atomic.Int32
	if testJS != "" {
		handler = withSelftest(handler, sh, store, func(report []byte, ok bool) {
			fmt.Printf("SELFTEST %s\n", report)
			if !ok {
				exit.Store(1)
			}
			// let the web view finish the request before the app goes away
			go func() { time.Sleep(200 * time.Millisecond); sh.app.Quit() }()
		})
	}

	app := application.New(application.Options{
		Name:        "berglas-ui",
		Description: "Version " + version + "\nA desktop ui for berglas secrets.\nUses your gcloud application-default credentials.",
		Logger:      log,
		Assets:      application.AssetOptions{Handler: handler},
		// closing the window quits, as it always has
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
		// on macOS the process ends right after this, with exit code 0
		// unless it is ended here (see cleanups)
		PostShutdown: func() {
			cleanup()
			if exit.Load() != 0 {
				fmt.Fprintln(os.Stderr, "error: self-test failed")
				os.Exit(1)
			}
		},
	})
	sh.app = app
	sh.notes = notifications.New()
	app.Menu.Set(appMenu(app, sh))

	sh.win = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:     "berglas-ui",
		Width:     1440,
		Height:    900,
		MinWidth:  900,
		MinHeight: 600,
		// keep the window out of screenshots, recordings and screen shares
		// (NSWindowSharingNone) unless the config allows it
		ContentProtectionEnabled: !cfg.Get().AllowScreenCapture,
		JS:                       loadRuntimeJS,
		// a self-test window stays in front: WebKit slows the timers of a hidden
		// page (covered or minimised) to about once a second, and a run that
		// takes ~50 s in front can take ~280 s, near the 300 s timeout
		AlwaysOnTop: testJS != "",
	})

	// The app opens filling the screen; Width and Height are the size it
	// restores to. Not as a start state: Wails v3 zooms the window before it
	// is on screen, and it stays at about 1440x900
	// (https://github.com/wailsapp/wails/issues/6597). Self-tests keep the
	// fixed 1440x900, so the layout they check doesn't depend on the screen.
	if testJS == "" {
		app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
			sh.win.Maximise()
		})
	}

	// berglas-ui:// links (Info.plist registers the scheme)
	app.Event.OnApplicationEvent(events.Common.ApplicationLaunchedWithUrl, func(e *application.ApplicationEvent) {
		sh.openLink(log, e.Context().URL())
	})
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		api.StartWatcher(app.Context(), func(c server.Change) { sh.watchChanged(log, c) })
	})
	// the page has loaded (again, after a reload) and can take commands
	sh.win.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		sh.pageReady()
		if testJS == "" {
			return
		}
		// the test drives the window; a person's input would only throw it off
		sh.win.SetTitle("berglas-ui — self-test running (input is ignored; ⌘Q quits)")
		sh.win.ExecJS(selftestGuardJS + "\n" + testJS)
		go func() {
			time.Sleep(300 * time.Second)
			fmt.Println("SELFTEST timeout: no report from the web view")
			exit.Store(1)
			app.Quit()
		}()
	})
	err = app.Run()
	if err != nil {
		return err
	}
	if exit.Load() != 0 {
		return fmt.Errorf("self-test failed")
	}
	return nil
}

// demoConfig is the throwaway config demo mode uses: the demo sources, with
// the bucket grouped by service and environment. The full self-test also
// needs prod names protected (its 428 check) and a 3 s clipboard clear (its
// auto-clear check). skin, when set (BERGLAS_UI_SKIN), picks the skin.
func demoConfig(selftest bool, skin string) string {
	body := "# demo config; deleted when the app quits\n" +
		"sources:\n" +
		"  - backend: storage\n    parent: demo-bucket\n    group: \"{service}-{env}-env\"\n" +
		"  - backend: sm\n    parent: demo-project\n" +
		"credentials:\n  choices:\n    - label: deployer (demo)\n      impersonateServiceAccount: deployer@demo-project.iam.gserviceaccount.com\n"
	if selftest {
		body += "protect: [\"*-prod-env\"]\nclipboardClearSeconds: 3\n"
	}
	if skin != "" {
		body += "skin: " + strconv.Quote(skin) + "\n"
	}
	return body
}

// appMenu is the standard mac menu bar. The Edit menu matters: without it,
// ⌘C, ⌘V, ⌘X, ⌘A and undo do nothing in the app's text fields. The app
// menu's About shows the app's Name and Description.
func appMenu(app *application.App, sh *shell) *application.Menu {
	m := app.Menu.New()
	m.AddRole(application.AppMenu)
	m.AddRole(application.EditMenu)
	// zoom and find run in the page (core/commands.ts), which owns their state
	// during a self-test the window takes no input (selftest-guard.js), and
	// these items stay out of its way too; Quit, in the app menu, still works
	user := func(fn func()) func(*application.Context) {
		return func(*application.Context) {
			if sh.saveDir == "" {
				fn()
			}
		}
	}
	run := func(cmd string) func(*application.Context) {
		return user(func() {
			sh.win.ExecJS("window.berglasUI && window.berglasUI.run('" + cmd + "')")
		})
	}
	item := func(menu *application.Menu, label, accel string, click func(*application.Context)) {
		it := menu.Add(label).OnClick(click)
		if accel != "" {
			it.SetAccelerator(accel)
		}
	}
	// the Edit menu is the system's, so find gets its own
	find := m.AddSubmenu("Find")
	item(find, "Find…", "CmdOrCtrl+F", run("find"))
	item(find, "Find Next", "CmdOrCtrl+G", run("findNext"))
	item(find, "Find Previous", "CmdOrCtrl+Shift+G", run("findPrev"))
	// ⌘K opens the command palette (core/palette.ts): secrets, sources, actions
	goMenu := m.AddSubmenu("Go")
	item(goMenu, "Go To…", "CmdOrCtrl+K", run("palette"))
	// Settings… (⌘,) sits here, as it did when the app menu was fixed
	item(goMenu, "Settings…", "CmdOrCtrl+,", run("settings"))
	item(goMenu, "Set Up Sources…", "", run("setup"))
	item(goMenu, "Keyboard Shortcuts", "", run("shortcuts"))
	goMenu.AddSeparator()
	item(goMenu, "Lock", "CmdOrCtrl+L", run("lock"))
	view := m.AddSubmenu("View")
	// the side bar: sources and the secret list (core/hooks/useSidebar.ts)
	item(view, "Hide or Show Side Bar", "CmdOrCtrl+B", run("sidebar"))
	view.AddSeparator()
	item(view, "Zoom In", "CmdOrCtrl+=", run("zoomIn"))
	item(view, "Zoom Out", "CmdOrCtrl+-", run("zoomOut"))
	item(view, "Actual Size", "CmdOrCtrl+0", run("zoomReset"))
	view.AddSeparator()
	item(view, "Reload", "CmdOrCtrl+R", user(func() { sh.win.Reload() }))
	item(view, "Toggle Full Screen", "CmdOrCtrl+Ctrl+F", user(func() { sh.win.ToggleFullscreen() }))
	m.AddRole(application.WindowMenu)
	return m
}

// withSelftest adds the self-test's routes: POST /__selftest takes the
// report; GET /__selftest/clipboard and /__selftest/opened let the script
// check what the app did with a copy or a link.
func withSelftest(next http.Handler, sh *shell, store secrets.Store, done func(report []byte, ok bool)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/__selftest/clipboard":
			t, _ := sh.ClipboardText()
			_, _ = io.WriteString(w, t)
			return
		case "/__selftest/clipboard-types":
			// the pasteboard types only, never the text
			_, _ = io.WriteString(w, strings.Join(clipboardTypes(), "\n"))
			return
		case "/__selftest/opened":
			_, _ = fmt.Fprint(w, strings.Join(*sh.opened, "\n"))
			return
		case "/__selftest/link":
			// as if macOS handed the app this link
			sh.openLink(slog.Default(), r.URL.Query().Get("u"))
			return
		case "/__selftest/notified":
			sh.mu.Lock()
			_, _ = fmt.Fprint(w, strings.Join(sh.notified, "\n"))
			sh.mu.Unlock()
			return
		case "/__selftest/external-write":
			// a write that doesn't go through the core, as another person's would
			if err := externalWrite(store, r.URL.Query().Get("name")); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
			}
			return
		case "/__selftest/resize":
			// resize the window, as dragging it or tiling it to a side would
			q := r.URL.Query()
			wd, _ := strconv.Atoi(q.Get("w"))
			ht, _ := strconv.Atoi(q.Get("h"))
			if wd > 0 && ht > 0 {
				sh.win.SetSize(wd, ht)
			}
			return
		case "/__selftest/progress":
			fmt.Printf("SELFTEST step: %s\n", r.URL.Query().Get("step"))
			return
		case "/__selftest/authed":
			_, _ = fmt.Fprint(w, sh.authed)
			return
		case "/__selftest/saved":
			// the last saved file's name, mode and size; never its content
			st, err := os.Stat(sh.saved)
			if err != nil {
				_, _ = fmt.Fprintf(w, `{"error":%q}`, err.Error())
				return
			}
			_, _ = fmt.Fprintf(w, `{"name":%q,"mode":"%o","size":%d}`, filepath.Base(sh.saved), st.Mode().Perm(), st.Size())
			return
		case "/__selftest":
		default:
			next.ServeHTTP(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
		done(body, r.URL.Query().Get("ok") == "1")
	})
}

// externalWrite adds a version to a demo secret without going through the
// core, as another person's write would. It refuses anything but the
// in-memory demo store, so a self-test can never write to Google Cloud.
func externalWrite(store secrets.Store, name string) error {
	m, ok := store.(*secrets.Memory)
	if !ok {
		return fmt.Errorf("external writes are for the demo store only")
	}
	_, err := m.Update(context.Background(), secrets.UpdateInput{Backend: secrets.Storage, Parent: "demo-bucket", Name: name, Plaintext: []byte("CHANGED_BY=someone-else\n")})
	return err
}
