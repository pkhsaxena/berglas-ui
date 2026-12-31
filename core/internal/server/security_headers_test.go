package server

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/secrets"
)

// wantCSP is the exact policy securityHeaders sends. Changing it should be a
// deliberate edit here too, checked against cspLoosening below.
const wantCSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

// wantSecurityHeaders are the headers every response must carry, with their
// exact values.
var wantSecurityHeaders = map[string]string{
	"Cache-Control":           "no-store",
	"X-Content-Type-Options":  "nosniff",
	"X-Frame-Options":         "DENY",
	"Referrer-Policy":         "no-referrer",
	"Content-Security-Policy": wantCSP,
}

// checkSecurityHeaders fails the test for every header that is missing, sent
// twice or has another value, and for any loosening of the CSP.
func checkSecurityHeaders(t *testing.T, header http.Header) {
	t.Helper()
	for name, want := range wantSecurityHeaders {
		values := header.Values(name)
		switch {
		case len(values) == 0:
			t.Errorf("%s is missing, want %q", name, want)
		case len(values) > 1:
			t.Errorf("%s is sent %d times (%q), want once", name, len(values), values)
		case values[0] != want:
			t.Errorf("%s = %q, want %q", name, values[0], want)
		}
	}
	for _, problem := range cspLoosening(header.Get("Content-Security-Policy")) {
		t.Errorf("Content-Security-Policy is looser than it should be: %s", problem)
	}
}

// parseCSP splits a policy into its directives and their sources.
func parseCSP(policy string) map[string][]string {
	directives := map[string][]string{}
	for _, part := range strings.Split(policy, ";") {
		fields := strings.Fields(part)
		if len(fields) == 0 {
			continue
		}
		directives[strings.ToLower(fields[0])] = fields[1:]
	}
	return directives
}

// cspLoosening lists what in policy would let a page run or load more than the
// ui needs: script from anywhere but our own origin, a wildcard or scheme-wide
// source, eval, inline script, framing by other sites, or a base or form
// target elsewhere. No directive may allow 'unsafe-inline', style-src
// included: the ui sets inline styles through element.style, which CSP does
// not block. Only img-src may allow data: URLs.
func cspLoosening(policy string) []string {
	var problems []string
	directives := parseCSP(policy)
	required := map[string][]string{
		"default-src":     {"'self'"},
		"script-src":      {"'self'"},
		"style-src":       {"'self'"},
		"connect-src":     {"'self'"},
		"frame-ancestors": {"'none'"},
		"base-uri":        {"'none'"},
		"form-action":     {"'self'"},
	}
	for directive, want := range required {
		got, ok := directives[directive]
		if !ok {
			problems = append(problems, directive+" is missing")
			continue
		}
		if strings.Join(got, " ") != strings.Join(want, " ") {
			problems = append(problems, directive+" is "+strings.Join(got, " ")+", want "+strings.Join(want, " "))
		}
	}
	for directive, sources := range directives {
		for _, source := range sources {
			lowered := strings.ToLower(source)
			switch {
			case strings.Contains(lowered, "*"):
				problems = append(problems, directive+" allows wildcard source "+source)
			case lowered == "http:" || lowered == "https:" || lowered == "ws:" || lowered == "wss:" || lowered == "blob:" || lowered == "filesystem:":
				problems = append(problems, directive+" allows every "+source+" url")
			case lowered == "data:" && directive != "img-src":
				problems = append(problems, directive+" allows data: urls")
			case lowered == "'unsafe-eval'" || lowered == "'wasm-unsafe-eval'" || lowered == "'unsafe-hashes'":
				problems = append(problems, directive+" allows "+source)
			case lowered == "'unsafe-inline'":
				problems = append(problems, directive+" allows 'unsafe-inline'")
			}
		}
	}
	return problems
}

func TestCSPLoosening(t *testing.T) {
	if problems := cspLoosening(wantCSP); len(problems) != 0 {
		t.Fatalf("the shipped policy is flagged: %q", problems)
	}
	// Each of these loosens the shipped policy in one way; the check must
	// catch every one, or it would let that change through unnoticed.
	loosened := map[string]string{
		"inline script":            strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' 'unsafe-inline'", 1),
		"eval":                     strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' 'unsafe-eval'", 1),
		"wasm eval":                strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", 1),
		"wildcard script":          strings.Replace(wantCSP, "script-src 'self'", "script-src *", 1),
		"wildcard subdomain":       strings.Replace(wantCSP, "connect-src 'self'", "connect-src 'self' https://*.example.com", 1),
		"every https url":          strings.Replace(wantCSP, "img-src 'self' data:", "img-src 'self' data: https:", 1),
		"data script":              strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' data:", 1),
		"blob script":              strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' blob:", 1),
		"third-party script":       strings.Replace(wantCSP, "script-src 'self'", "script-src 'self' https://cdn.example.com", 1),
		"no script-src":            strings.Replace(wantCSP, "script-src 'self'; ", "", 1),
		"wildcard default":         strings.Replace(wantCSP, "default-src 'self'", "default-src *", 1),
		"framing by self":          strings.Replace(wantCSP, "frame-ancestors 'none'", "frame-ancestors 'self'", 1),
		"no frame-ancestors":       strings.Replace(wantCSP, "frame-ancestors 'none'; ", "", 1),
		"base anywhere":            strings.Replace(wantCSP, "base-uri 'none'", "base-uri *", 1),
		"forms to another site":    strings.Replace(wantCSP, "form-action 'self'", "form-action 'self' https://evil.example", 1),
		"inline in default":        strings.Replace(wantCSP, "default-src 'self'", "default-src 'self' 'unsafe-inline'", 1),
		"inline style":             strings.Replace(wantCSP, "style-src 'self'", "style-src 'self' 'unsafe-inline'", 1),
		"no style-src":             strings.Replace(wantCSP, "style-src 'self'; ", "", 1),
		"connect to every wss url": strings.Replace(wantCSP, "connect-src 'self'", "connect-src 'self' wss:", 1),
	}
	for name, policy := range loosened {
		t.Run(name, func(t *testing.T) {
			if policy == wantCSP {
				t.Fatal("the replacement did not change the policy; fix the test case")
			}
			if problems := cspLoosening(policy); len(problems) == 0 {
				t.Fatalf("not flagged: %s", policy)
			}
		})
	}
}

// headerTestUI is a built ui: a page and one asset.
var headerTestUI = fstest.MapFS{
	"index.html":    {Data: []byte("<!doctype html><title>berglas-ui</title><script type=\"module\" src=\"/assets/app.js\"></script>")},
	"assets/app.js": {Data: []byte("console.log('berglas-ui')")},
}

func headerTestServer(t *testing.T) *Server {
	t.Helper()
	cfg, err := config.Load(filepath.Join(t.TempDir(), "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	return New(testToken, secrets.NewDemo(), cfg, headerTestUI, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestSecurityHeadersOnEveryResponse(t *testing.T) {
	browser := headerTestServer(t).Handler()
	unbuilt := newTestServer() // no ui embedded

	withToken := func(r *http.Request) *http.Request {
		r.Header.Set("Authorization", "Bearer "+testToken)
		return r
	}
	request := func(method, host, path, body string) *http.Request {
		var reader io.Reader
		if body != "" {
			reader = strings.NewReader(body)
		}
		r := httptest.NewRequest(method, path, reader)
		r.Host = host
		return r
	}
	const host = "127.0.0.1:8740"

	tests := []struct {
		name    string
		handler http.Handler
		req     *http.Request
		want    int
	}{
		{"page", browser, request(http.MethodGet, host, "/", ""), http.StatusOK},
		{"client-side route falls back to the page", browser, request(http.MethodGet, host, "/secrets/sm/project", ""), http.StatusOK},
		{"asset", browser, request(http.MethodGet, host, "/assets/app.js", ""), http.StatusOK},
		{"api ok", browser, withToken(request(http.MethodGet, host, "/api/desktop", "")), http.StatusOK},
		{"api ok with cookie", browser, func() *http.Request {
			r := request(http.MethodGet, "localhost:8740", "/api/desktop", "")
			r.AddCookie(&http.Cookie{Name: "berglas_ui_8740", Value: testToken})
			return r
		}(), http.StatusOK},
		{"api auth state before sign-in", browser, request(http.MethodGet, host, "/api/auth/state", ""), http.StatusOK},
		{"api bad request", browser, withToken(request(http.MethodGet, host, "/api/secrets?backend=bogus&parent=x", "")), http.StatusBadRequest},
		{"api bad json", browser, withToken(request(http.MethodPost, host, "/api/secrets/read", "{")), http.StatusBadRequest},
		{"api unauthorized", browser, request(http.MethodGet, host, "/api/desktop", ""), http.StatusUnauthorized},
		{"api unknown endpoint", browser, withToken(request(http.MethodGet, host, "/api/nope", "")), http.StatusNotFound},
		{"api cross-site", browser, func() *http.Request {
			r := withToken(request(http.MethodGet, host, "/api/desktop", ""))
			r.Header.Set("Sec-Fetch-Site", "cross-site")
			return r
		}(), http.StatusForbidden},
		{"api foreign origin", browser, func() *http.Request {
			r := withToken(request(http.MethodGet, host, "/api/desktop", ""))
			r.Header.Set("Origin", "https://evil.example")
			return r
		}(), http.StatusForbidden},
		{"launch link redirect", browser, request(http.MethodGet, host, "/auth?token="+testToken, ""), http.StatusSeeOther},
		{"launch link with a bad token", browser, request(http.MethodGet, host, "/auth?token=nope", ""), http.StatusUnauthorized},
		{"host not allowed", browser, request(http.MethodGet, "evil.example:8740", "/", ""), http.StatusForbidden},
		{"host not allowed on the api", browser, withToken(request(http.MethodGet, "evil.example:8740", "/api/desktop", "")), http.StatusForbidden},
		{"ui not built", unbuilt, request(http.MethodGet, host, "/", ""), http.StatusNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tt.handler.ServeHTTP(rec, tt.req)
			if rec.Code != tt.want {
				t.Fatalf("status = %d, want %d; body: %s", rec.Code, tt.want, rec.Body.String())
			}
			checkSecurityHeaders(t, rec.Header())
		})
	}
}

func TestSecurityHeadersWithPasskeys(t *testing.T) {
	h, _ := newPasskeyServer(t)
	tests := []struct {
		name, host, path string
		want             int
	}{
		{"redirect to the passkey host", "127.0.0.1:8740", "/", http.StatusTemporaryRedirect},
		{"page at the passkey host", PasskeyHost + ":8740", "/", http.StatusNotFound}, // no ui embedded
		{"api before sign-in", PasskeyHost + ":8740", "/api/status", http.StatusUnauthorized},
		{"auth state", PasskeyHost + ":8740", "/api/auth/state", http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, tt.path, nil)
			r.Host = tt.host
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, r)
			if rec.Code != tt.want {
				t.Fatalf("status = %d, want %d; body: %s", rec.Code, tt.want, rec.Body.String())
			}
			checkSecurityHeaders(t, rec.Header())
		})
	}
}

func TestSecurityHeadersInTheDesktopApp(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	s := New("", secrets.NewDemo(), cfg, headerTestUI, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.Demo = true
	h := s.DesktopHandler(&fakeDesktop{})

	steps := []struct {
		name, method, path string
		want               int
	}{
		{"page", http.MethodGet, "/", http.StatusOK},
		{"asset", http.MethodGet, "/assets/app.js", http.StatusOK},
		{"api ok", http.MethodGet, "/api/desktop", http.StatusOK},
		{"api bad request", http.MethodGet, "/api/secrets?backend=bogus&parent=x", http.StatusBadRequest},
		{"api unknown endpoint", http.MethodGet, "/api/nope", http.StatusNotFound},
		{"lock", http.MethodPost, "/api/desktop/lock", http.StatusOK},
		{"api refused while locked", http.MethodGet, "/api/secrets?backend=sm&parent=demo", http.StatusLocked},
	}
	// The steps run in order: the last one needs the lock taken before it.
	for _, step := range steps {
		rec := desk(h, step.method, step.path, "")
		if rec.Code != step.want {
			t.Fatalf("%s: status = %d, want %d; body: %s", step.name, rec.Code, step.want, rec.Body.String())
		}
		t.Run(step.name, func(t *testing.T) { checkSecurityHeaders(t, rec.Header()) })
	}
}
