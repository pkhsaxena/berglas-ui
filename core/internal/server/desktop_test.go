package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/secrets"
)

type fakeDesktop struct {
	board  string
	opened []string
	// saveTo is what SaveFile returns ("" = the user cancelled)
	saveTo string
	asked  string
}

func (f *fakeDesktop) SetClipboard(t string) error    { f.board = t; return nil }
func (f *fakeDesktop) ClipboardText() (string, error) { return f.board, nil }
func (f *fakeDesktop) OpenURL(u string) error         { f.opened = append(f.opened, u); return nil }
func (f *fakeDesktop) CanAuthenticate() bool          { return true }
func (f *fakeDesktop) Authenticate(reason string) (bool, error) {
	f.asked = reason
	return f.saveTo != "no", nil
}
func (f *fakeDesktop) SaveFile(name string) (string, error) {
	f.asked = name
	return f.saveTo, nil
}

func desktopServer(t *testing.T, cfgBody string) (http.Handler, *fakeDesktop) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(cfgBody), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	d := &fakeDesktop{}
	s := New("", secrets.NewDemo(), cfg, nil, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.Demo = true
	return s.DesktopHandler(d), d
}

// desk sends a request the way the web view does: no token, host "wails".
func desk(h http.Handler, method, path, body string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "wails://wails"+path, strings.NewReader(body))
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

func TestDesktopNeedsNoTokenButKeepsPolicy(t *testing.T) {
	h, _ := desktopServer(t, "protect: [\"search-*\"]\n")
	if rec := desk(h, http.MethodGet, "/api/desktop", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /api/desktop: %d", rec.Code)
	}
	if rec := desk(h, http.MethodGet, "/api/secrets?backend=storage&parent=demo-bucket", ""); rec.Code != http.StatusOK {
		t.Fatalf("list without token: %d %s", rec.Code, rec.Body)
	}
	if rec := desk(h, http.MethodPost, "/api/secrets/update", update); rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("protected write without confirm: %d, want 428", rec.Code)
	}
	if rec := desk(h, http.MethodPost, "/api/secrets/update", update, ConfirmHeader, "search-api-key"); rec.Code != http.StatusOK {
		t.Fatalf("protected write with confirm: %d %s", rec.Code, rec.Body)
	}
}

func TestDesktopClipboardClearsOnlyItsOwnValue(t *testing.T) {
	h, d := desktopServer(t, "")
	if rec := desk(h, http.MethodPost, "/api/desktop/clipboard", `{"text":"s3cret"}`); rec.Code != http.StatusOK || d.board != "s3cret" {
		t.Fatalf("set: %d board %q", rec.Code, d.board)
	}
	d.board = "copied later"
	if rec := desk(h, http.MethodPost, "/api/desktop/clipboard/clear", `{"ifEquals":"s3cret"}`); !strings.Contains(rec.Body.String(), `"cleared":false`) || d.board != "copied later" {
		t.Fatalf("clear of a replaced value: %s board %q", rec.Body, d.board)
	}
	d.board = "s3cret"
	if rec := desk(h, http.MethodPost, "/api/desktop/clipboard/clear", `{"ifEquals":"s3cret"}`); !strings.Contains(rec.Body.String(), `"cleared":true`) || d.board != "" {
		t.Fatalf("clear: %s board %q", rec.Body, d.board)
	}
}

func TestDesktopOpenAllowsOnlyWebAndMail(t *testing.T) {
	h, d := desktopServer(t, "")
	for _, u := range []string{"mailto:a@example.com", "https://example.com/x"} {
		if rec := desk(h, http.MethodPost, "/api/desktop/open", `{"url":"`+u+`"}`); rec.Code != http.StatusOK {
			t.Fatalf("open %s: %d", u, rec.Code)
		}
	}
	for _, u := range []string{"file:///etc/passwd", "javascript:alert(1)", "/Applications/Calculator.app", "x-apple.systempreferences:"} {
		if rec := desk(h, http.MethodPost, "/api/desktop/open", `{"url":"`+u+`"}`); rec.Code != http.StatusBadRequest {
			t.Fatalf("open %s: %d, want 400", u, rec.Code)
		}
	}
	if len(d.opened) != 2 {
		t.Fatalf("opened %v", d.opened)
	}
}

// the app-only routes (clipboard, links, Touch ID, saving files) are not in
// the browser version; only the probe answers there, and it says no
func TestBrowserHandlerHasNoDesktopRoutes(t *testing.T) {
	h := demoServer(t, "")
	for _, path := range []string{"/api/desktop/lock", "/api/desktop/clipboard", "/api/desktop/clipboard/clear", "/api/desktop/open", "/api/desktop/authenticate", "/api/desktop/save"} {
		if rec := post(h, path, "{}"); rec.Code != http.StatusNotFound {
			t.Errorf("browser POST %s: %d, want 404", path, rec.Code)
		}
	}
}

func TestDesktopSaveWritesPrivateFileAndAudits(t *testing.T) {
	dir := t.TempDir()
	audit := filepath.Join(dir, "audit.log")
	h, d := desktopServer(t, "auditLog: "+audit+"\nprotect: [\"*-prod-env\"]\n")
	out := filepath.Join(dir, "out.env")
	// a stale wider file must end up 0600
	if err := os.WriteFile(out, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	d.saveTo = out
	rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"storage","parent":"demo-bucket","name":"orders-dev-env"}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), out) {
		t.Fatalf("save: %d %s", rec.Code, rec.Body)
	}
	if d.asked != "orders-dev-env.env" {
		t.Fatalf("default name %q", d.asked)
	}
	st, err := os.Stat(out)
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v err %v", st.Mode(), err)
	}
	b, _ := os.ReadFile(out)
	if !strings.HasPrefix(string(b), "API_URL=") {
		t.Fatal("file does not hold the secret's value")
	}
	if strings.Contains(rec.Body.String(), "API_URL") {
		t.Fatal("the response must not carry the value")
	}
	log, _ := os.ReadFile(audit)
	if !strings.Contains(string(log), `"action":"export"`) || !strings.Contains(string(log), out) || strings.Contains(string(log), "API_URL") {
		t.Fatalf("audit line: %s", log)
	}

	// protected: refused without the typed name, allowed with it
	if rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"storage","parent":"demo-bucket","name":"orders-prod-env"}`); rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("protected without confirm: %d", rec.Code)
	}
	if rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"storage","parent":"demo-bucket","name":"orders-prod-env"}`, ConfirmHeader, "orders-prod-env"); rec.Code != http.StatusOK {
		t.Fatalf("protected with confirm: %d %s", rec.Code, rec.Body)
	}

	// a Secret Manager project number would get past protect rules set for
	// the project's ID, even with the header
	if rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"sm","parent":"123456789012","name":"orders-prod-env"}`, ConfirmHeader, "orders-prod-env"); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "project_number") {
		t.Fatalf("project number: %d %s", rec.Code, rec.Body)
	}

	// cancelled: nothing written
	d.saveTo = ""
	if rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"storage","parent":"demo-bucket","name":"tls-cert"}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "cancelled") {
		t.Fatalf("cancel: %d %s", rec.Code, rec.Body)
	}
}

func TestExportName(t *testing.T) {
	for in, want := range map[string]string{"payments-dev-env": "payments-dev-env.env", "a/b/tls-cert": "tls-cert", "x:y": "x_y", "db_env": "db_env.env"} {
		if got := exportName(in); got != want {
			t.Errorf("exportName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDesktopAuthenticate(t *testing.T) {
	h, d := desktopServer(t, "")
	if rec := desk(h, http.MethodGet, "/api/desktop", ""); !strings.Contains(rec.Body.String(), `"auth":true`) {
		t.Fatalf("GET /api/desktop: %s", rec.Body)
	}
	if rec := desk(h, http.MethodPost, "/api/desktop/authenticate", `{}`); !strings.Contains(rec.Body.String(), `"ok":true`) || d.asked != "unlock berglas-ui" {
		t.Fatalf("authenticate: %s (asked %q)", rec.Body, d.asked)
	}
	d.saveTo = "no"
	if rec := desk(h, http.MethodPost, "/api/desktop/authenticate", `{"reason":"x"}`); !strings.Contains(rec.Body.String(), `"ok":false`) {
		t.Fatalf("refused: %s", rec.Body)
	}
}

// A reload starts the page over, so the lock is kept in the core: nothing
// reads or writes a secret until Touch ID (or the password) unlocks it.
func TestDesktopLockSurvivesAReload(t *testing.T) {
	h, d := desktopServer(t, "")
	list := "/api/secrets?backend=storage&parent=demo-bucket"
	if rec := desk(h, http.MethodPost, "/api/desktop/lock", ""); rec.Code != http.StatusOK {
		t.Fatalf("lock: %d", rec.Code)
	}
	// the reloaded page learns it's locked, and can still start
	if rec := desk(h, http.MethodGet, "/api/desktop", ""); !strings.Contains(rec.Body.String(), `"locked":true`) {
		t.Fatalf("GET /api/desktop: %s", rec.Body)
	}
	for _, p := range []string{"/api/status", "/api/config"} {
		if rec := desk(h, http.MethodGet, p, ""); rec.Code != http.StatusOK {
			t.Fatalf("%s while locked: %d", p, rec.Code)
		}
	}
	if rec := desk(h, http.MethodGet, list, ""); rec.Code != http.StatusLocked {
		t.Fatalf("list while locked: %d, want 423", rec.Code)
	}
	if rec := desk(h, http.MethodPost, "/api/secrets/read", `{"backend":"storage","parent":"demo-bucket","name":"orders-dev-env"}`); rec.Code != http.StatusLocked {
		t.Fatalf("read while locked: %d, want 423", rec.Code)
	}
	if rec := desk(h, http.MethodPost, "/api/desktop/save", `{"backend":"storage","parent":"demo-bucket","name":"orders-dev-env"}`); rec.Code != http.StatusLocked {
		t.Fatalf("save while locked: %d, want 423", rec.Code)
	}
	// a failed Touch ID keeps it locked
	d.saveTo = "no"
	desk(h, http.MethodPost, "/api/desktop/authenticate", `{}`)
	if rec := desk(h, http.MethodGet, list, ""); rec.Code != http.StatusLocked {
		t.Fatalf("list after a failed unlock: %d, want 423", rec.Code)
	}
	d.saveTo = ""
	if rec := desk(h, http.MethodPost, "/api/desktop/authenticate", `{}`); !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("unlock: %s", rec.Body)
	}
	if rec := desk(h, http.MethodGet, list, ""); rec.Code != http.StatusOK {
		t.Fatalf("list after unlocking: %d", rec.Code)
	}
}

// The ui asks on every load whether it runs in the app: the browser version
// says no with a 200 (a 404 would show as an error in the console), and the
// app's own answer still wins in the app.
func TestDesktopProbeAnswersInBothVersions(t *testing.T) {
	var got map[string]bool
	rec := get(newTestServer(), "/api/desktop")
	if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusOK || err != nil || got["desktop"] {
		t.Errorf("browser: %d %s", rec.Code, rec.Body)
	}
	h, _ := desktopServer(t, "")
	rec = desk(h, http.MethodGet, "/api/desktop", "")
	got = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &got); rec.Code != http.StatusOK || err != nil || !got["desktop"] {
		t.Errorf("app: %d %s", rec.Code, rec.Body)
	}
}
