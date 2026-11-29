package server

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fxamacker/cbor/v2"
	"github.com/go-webauthn/webauthn/webauthn"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/secrets"
)

const pkHost = PasskeyHost + ":8740"

var b64 = base64.RawURLEncoding

// softKey is a software passkey: what Touch ID or a security key would do,
// enough to drive the core's register and sign-in endpoints.
type softKey struct {
	id     []byte
	key    *ecdsa.PrivateKey
	user   []byte // the user handle it was registered for
	origin string
	count  uint32 // the use counter a sign-in reports (synced passkeys: 0)
}

func newSoftKey(t *testing.T) *softKey {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 16)
	rand.Read(id)
	return &softKey{id: id, key: k, origin: "http://" + pkHost}
}

func clientData(typ, challenge, origin string) []byte {
	b, _ := json.Marshal(map[string]string{"type": typ, "challenge": challenge, "origin": origin})
	return b
}

func rpHash() []byte {
	h := sha256.Sum256([]byte(PasskeyHost))
	return h[:]
}

// create answers registration options with a "none" attestation.
func (k *softKey) create(t *testing.T, options json.RawMessage) []byte {
	t.Helper()
	var o struct {
		Challenge string `json:"challenge"`
		User      struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	if err := json.Unmarshal(options, &o); err != nil {
		t.Fatal(err)
	}
	var err error
	if k.user, err = b64.DecodeString(o.User.ID); err != nil {
		t.Fatal(err)
	}
	x, y := k.key.X.FillBytes(make([]byte, 32)), k.key.Y.FillBytes(make([]byte, 32))
	cose, _ := cbor.Marshal(map[int]any{1: 2, 3: -7, -1: 1, -2: x, -3: y})
	auth := append([]byte{}, rpHash()...)
	auth = append(auth, 0x01|0x04|0x40, 0, 0, 0, 0) // UP, UV, attested data; count 0
	auth = append(auth, make([]byte, 16)...)        // aaguid
	auth = binary.BigEndian.AppendUint16(auth, uint16(len(k.id)))
	auth = append(auth, k.id...)
	auth = append(auth, cose...)
	att, _ := cbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": auth})
	body, _ := json.Marshal(map[string]any{
		"id": b64.EncodeToString(k.id), "rawId": b64.EncodeToString(k.id), "type": "public-key",
		"response": map[string]string{
			"clientDataJSON":    b64.EncodeToString(clientData("webauthn.create", o.Challenge, k.origin)),
			"attestationObject": b64.EncodeToString(att),
		},
	})
	return body
}

// get answers sign-in options.
func (k *softKey) get(t *testing.T, options json.RawMessage) []byte {
	t.Helper()
	var o struct {
		Challenge string `json:"challenge"`
	}
	if err := json.Unmarshal(options, &o); err != nil {
		t.Fatal(err)
	}
	cd := clientData("webauthn.get", o.Challenge, k.origin)
	auth := binary.BigEndian.AppendUint32(append(append([]byte{}, rpHash()...), 0x01|0x04), k.count)
	h := sha256.Sum256(cd)
	digest := sha256.Sum256(append(append([]byte{}, auth...), h[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, k.key, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{
		"id": b64.EncodeToString(k.id), "rawId": b64.EncodeToString(k.id), "type": "public-key",
		"response": map[string]string{
			"clientDataJSON":    b64.EncodeToString(cd),
			"authenticatorData": b64.EncodeToString(auth),
			"signature":         b64.EncodeToString(sig),
			"userHandle":        b64.EncodeToString(k.user),
		},
	})
	return body
}

type pkClient struct {
	t      *testing.T
	h      http.Handler
	cookie string // the session cookie's value; "" sends none
}

func (c *pkClient) do(method, host, path, body string) *httptest.ResponseRecorder {
	c.t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = host
	if c.cookie != "" {
		r.AddCookie(&http.Cookie{Name: "berglas_ui_8740", Value: c.cookie})
	}
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, r)
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == "berglas_ui_8740" {
			if !ck.HttpOnly || ck.SameSite != http.SameSiteStrictMode {
				c.t.Fatalf("cookie %+v: want HttpOnly SameSite=Strict", ck)
			}
			c.cookie = ck.Value
		}
	}
	return rec
}

func (c *pkClient) want(rec *httptest.ResponseRecorder, code int, what string) {
	c.t.Helper()
	if rec.Code != code {
		c.t.Fatalf("%s: status %d, want %d; body: %s", what, rec.Code, code, rec.Body.String())
	}
}

// api reaches a real endpoint that fails validation (400) once past sign-in.
func (c *pkClient) apiStatus() int {
	return c.do(http.MethodGet, pkHost, "/api/secrets?backend=bogus&parent=x", "").Code
}

type ceremonyResp struct {
	ID      string `json:"id"`
	Options json.RawMessage
}

func (c *pkClient) begin(path, body string) ceremonyResp {
	c.t.Helper()
	rec := c.do(http.MethodPost, pkHost, path, body)
	c.want(rec, http.StatusOK, path)
	var out struct {
		ID      string          `json:"id"`
		Options json.RawMessage `json:"options"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		c.t.Fatal(err)
	}
	return ceremonyResp{ID: out.ID, Options: out.Options}
}

func (c *pkClient) register(k *softKey, name string) *httptest.ResponseRecorder {
	cer := c.begin("/api/auth/register/begin", `{"name":"`+name+`"}`)
	return c.do(http.MethodPost, pkHost, "/api/auth/register/finish?id="+cer.ID, string(k.create(c.t, cer.Options)))
}

func (c *pkClient) signIn(k *softKey) *httptest.ResponseRecorder {
	cer := c.begin("/api/auth/login/begin", ``)
	return c.do(http.MethodPost, pkHost, "/api/auth/login/finish?id="+cer.ID, string(k.get(c.t, cer.Options)))
}

func newPasskeyServer(t *testing.T) (http.Handler, string) {
	t.Helper()
	return newPasskeyServerWith(t, "")
}

// newPasskeyServerWith is newPasskeyServer with this config file.
func newPasskeyServerWith(t *testing.T, cfgBody string) (http.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	if cfgBody != "" {
		if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(cfgBody), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	cfg, err := config.Load(filepath.Join(dir, "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "passkeys.json")
	pk, err := LoadPasskeys(path)
	if err != nil {
		t.Fatal(err)
	}
	s := New(testToken, secrets.NewDemo(), cfg, nil, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.Passkeys = pk
	return s.Handler(), path
}

func TestPasskeyFlow(t *testing.T) {
	h, path := newPasskeyServer(t)
	anon := &pkClient{t: t, h: h}

	// before any passkey: nothing opens the api
	anon.want(anon.do(http.MethodGet, pkHost, "/api/auth/state", ""), http.StatusOK, "state")
	if !strings.Contains(anon.do(http.MethodGet, pkHost, "/api/auth/state", "").Body.String(), `"registered":0`) {
		t.Fatal("state should say no passkey is registered")
	}
	if got := anon.apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("api without a session: %d, want 401", got)
	}
	bearer := httptest.NewRequest(http.MethodGet, "/api/secrets?backend=bogus&parent=x", nil)
	bearer.Host = pkHost
	bearer.Header.Set("Authorization", "Bearer "+testToken)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, bearer)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bearer token with passkeys on: %d, want 401", rec.Code)
	}
	anon.want(anon.do(http.MethodPost, pkHost, "/api/auth/login/begin", ""), http.StatusConflict, "sign-in with nothing registered")
	anon.want(anon.do(http.MethodPost, pkHost, "/api/auth/register/begin", `{"name":"x"}`), http.StatusUnauthorized, "register without the setup link")

	// page loads on other loopback names move to berglas-ui.localhost
	rec = anon.do(http.MethodGet, "127.0.0.1:8740", "/auth?token=abc", "")
	anon.want(rec, http.StatusTemporaryRedirect, "redirect")
	if loc := rec.Header().Get("Location"); loc != "http://"+pkHost+"/auth?token=abc" {
		t.Fatalf("redirect to %q", loc)
	}

	// the setup link gives a session that may only register
	setup := &pkClient{t: t, h: h}
	setup.want(setup.do(http.MethodGet, pkHost, "/auth?token=nope", ""), http.StatusUnauthorized, "wrong setup token")
	setup.want(setup.do(http.MethodGet, pkHost, "/auth?token="+testToken, ""), http.StatusSeeOther, "setup link")
	setupCookie := setup.cookie
	if got := setup.apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("api with the setup session: %d, want 401", got)
	}
	if !strings.Contains(setup.do(http.MethodGet, pkHost, "/api/auth/state", "").Body.String(), `"setup":true`) {
		t.Fatal("state should say setup")
	}

	key1 := newSoftKey(t)
	setup.want(setup.register(key1, "Safari on Mac"), http.StatusOK, "register the first passkey")
	if setup.cookie == setupCookie {
		t.Fatal("registering should swap the setup session for a signed-in one")
	}
	if got := setup.apiStatus(); got != http.StatusBadRequest {
		t.Fatalf("api after registering: %d, want 400 (past sign-in)", got)
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("passkeys.json: %v, mode %v; want 0600", err, fi.Mode().Perm())
	}

	// the setup link and its old session are done
	again := &pkClient{t: t, h: h}
	again.want(again.do(http.MethodGet, pkHost, "/auth?token="+testToken, ""), http.StatusForbidden, "setup link after a passkey exists")
	old := &pkClient{t: t, h: h, cookie: setupCookie}
	if got := old.apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("old setup session: %d, want 401", got)
	}
	old.want(old.do(http.MethodPost, pkHost, "/api/auth/register/begin", `{"name":"x"}`), http.StatusUnauthorized, "old setup session registering")

	// signing in from a fresh browser
	b := &pkClient{t: t, h: h}
	b.want(b.signIn(key1), http.StatusOK, "sign in")
	if got := b.apiStatus(); got != http.StatusBadRequest {
		t.Fatalf("api after sign-in: %d, want 400", got)
	}

	// a prompt can be answered once
	cer := anon.begin("/api/auth/login/begin", "")
	answer := string(key1.get(t, cer.Options))
	anon.want(anon.do(http.MethodPost, pkHost, "/api/auth/login/finish?id="+cer.ID, answer), http.StatusOK, "first answer")
	replay := &pkClient{t: t, h: h}
	replay.want(replay.do(http.MethodPost, pkHost, "/api/auth/login/finish?id="+cer.ID, answer), http.StatusBadRequest, "replayed answer")

	// a passkey that isn't registered, or an answer from another origin, fails
	stranger := newSoftKey(t)
	stranger.user = key1.user
	x := &pkClient{t: t, h: h}
	x.want(x.signIn(stranger), http.StatusUnauthorized, "unregistered passkey")
	elsewhere := *key1
	elsewhere.origin = "http://localhost:8740"
	x.want(x.signIn(&elsewhere), http.StatusUnauthorized, "answer made for another origin")
	if x.cookie != "" {
		t.Fatal("failed sign-ins must not set a session")
	}
	x.want(x.do(http.MethodPost, "127.0.0.1:8740", "/api/auth/login/begin", ""), http.StatusBadRequest, "ceremony on the wrong host")
	cross := httptest.NewRequest(http.MethodPost, "/api/auth/login/begin", nil)
	cross.Host = pkHost
	cross.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, cross)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin sign-in: %d, want 403", rec.Code)
	}

	// managing passkeys
	id1 := b64.EncodeToString(key1.id)
	b.want(b.do(http.MethodPost, pkHost, "/api/passkeys/delete", `{"id":"`+id1+`"}`), http.StatusConflict, "removing the last passkey")
	key2 := newSoftKey(t)
	b.want(b.register(key2, "Chrome"), http.StatusOK, "register a second passkey while signed in")
	b2 := &pkClient{t: t, h: h}
	b2.want(b2.signIn(key2), http.StatusOK, "sign in with the second passkey")
	rec = b2.do(http.MethodGet, pkHost, "/api/passkeys", "")
	b2.want(rec, http.StatusOK, "list")
	if !strings.Contains(rec.Body.String(), `"name":"Safari on Mac"`) || !strings.Contains(rec.Body.String(), `"name":"Chrome"`) {
		t.Fatalf("list: %s", rec.Body.String())
	}
	b2.want(b2.do(http.MethodPost, pkHost, "/api/passkeys/delete", `{"id":"`+id1+`"}`), http.StatusOK, "remove the first passkey")
	if got := b.apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("a browser signed in with a removed passkey: %d, want 401", got)
	}
	if got := b2.apiStatus(); got != http.StatusBadRequest {
		t.Fatalf("the other browser should stay signed in: %d", got)
	}
	x.want(x.signIn(key1), http.StatusUnauthorized, "sign in with a removed passkey")

	// sign out
	b2.want(b2.do(http.MethodPost, pkHost, "/api/auth/signout", ""), http.StatusOK, "sign out")
	if got := (&pkClient{t: t, h: h, cookie: b2.cookie}).apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("after sign-out: %d, want 401", got)
	}

	// the file holds what's registered, and nothing secret
	reloaded, err := LoadPasskeys(path)
	if err != nil || reloaded.Count() != 1 || reloaded.list()[0].Name != "Chrome" {
		t.Fatalf("reload: %v, %+v", err, reloaded)
	}
}

func TestLoadPasskeysRefusesUnsafeFiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "passkeys.json")
	if err := os.WriteFile(path, []byte(`{"userID":"AAAA","passkeys":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadPasskeys(path); err != nil {
		t.Fatalf("0600 file: %v", err)
	}
	if err := os.Chmod(path, 0o666); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadPasskeys(path); err == nil || !strings.Contains(err.Error(), "chmod 600") {
		t.Fatalf("world-writable file: err = %v, want a refusal", err)
	}
	if err := os.WriteFile(path, []byte(`not json`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadPasskeys(path); err == nil {
		t.Fatal("a broken file should be refused, not replaced")
	}
}

func TestSignOutIsLogged(t *testing.T) {
	dir := t.TempDir()
	cfg, err := config.Load(filepath.Join(dir, "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	pk, err := LoadPasskeys(filepath.Join(dir, "passkeys.json"))
	if err != nil {
		t.Fatal(err)
	}
	var logs strings.Builder
	s := New(testToken, secrets.NewDemo(), cfg, nil, "test", slog.New(slog.NewTextHandler(&logs, nil)))
	s.Passkeys = pk
	h := s.Handler()

	// no session: nothing to log
	(&pkClient{t: t, h: h}).do(http.MethodPost, pkHost, "/api/auth/signout", "")
	if strings.Contains(logs.String(), "signed out") {
		t.Fatalf("logged a sign-out without a session: %s", logs.String())
	}
	id := s.signIn.newSession(session{expires: time.Now().Add(time.Hour), cred: "x"})
	c := &pkClient{t: t, h: h, cookie: id}
	c.want(c.do(http.MethodPost, pkHost, "/api/auth/signout", ""), http.StatusOK, "sign out")
	if !strings.Contains(logs.String(), "signed out (sign-out or lock)") {
		t.Fatalf("sign-out not logged: %s", logs.String())
	}
	if _, ok := s.signIn.session(id); ok {
		t.Fatal("the session survived signing out")
	}
}

func TestSignOutEverywhere(t *testing.T) {
	dir := t.TempDir()
	cfg, err := config.Load(filepath.Join(dir, "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	pk, err := LoadPasskeys(filepath.Join(dir, "passkeys.json"))
	if err != nil {
		t.Fatal(err)
	}
	var logs strings.Builder
	s := New(testToken, secrets.NewDemo(), cfg, nil, "test", slog.New(slog.NewTextHandler(&logs, nil)))
	s.Passkeys = pk
	h := s.Handler()
	live := func() time.Time { return time.Now().Add(time.Hour) }
	safari := s.signIn.newSession(session{expires: live(), cred: "a"})
	firefox := s.signIn.newSession(session{expires: live(), cred: "b"})
	everywhere := `{"everywhere":true}`

	// no session, or only a setup one: nobody else is signed out
	(&pkClient{t: t, h: h}).do(http.MethodPost, pkHost, "/api/auth/signout", everywhere)
	setup := s.signIn.newSession(session{expires: live(), setup: true})
	(&pkClient{t: t, h: h, cookie: setup}).do(http.MethodPost, pkHost, "/api/auth/signout", everywhere)
	for _, id := range []string{safari, firefox} {
		if _, ok := s.signIn.session(id); !ok {
			t.Fatal("a browser without a full session signed the others out")
		}
	}

	// a bad body is refused, and changes nothing
	c := &pkClient{t: t, h: h, cookie: safari}
	c.want(c.do(http.MethodPost, pkHost, "/api/auth/signout", `{"everywere":true}`), http.StatusBadRequest, "misspelt field")
	if _, ok := s.signIn.session(firefox); !ok {
		t.Fatal("a refused sign-out ended a session")
	}

	c.want(c.do(http.MethodPost, pkHost, "/api/auth/signout", everywhere), http.StatusOK, "sign out everywhere")
	for _, id := range []string{safari, firefox} {
		if _, ok := s.signIn.session(id); ok {
			t.Fatal("a session survived signing out everywhere")
		}
	}
	if !strings.Contains(logs.String(), "signed out everywhere (lock)") {
		t.Fatalf("not logged: %s", logs.String())
	}
}

// registered signs up one passkey through the setup link and returns it with
// its now signed-in browser.
func registered(t *testing.T, h http.Handler) (*softKey, *pkClient) {
	t.Helper()
	c := &pkClient{t: t, h: h}
	c.want(c.do(http.MethodGet, pkHost, "/auth?token="+testToken, ""), http.StatusSeeOther, "setup link")
	k := newSoftKey(t)
	c.want(c.register(k, "key"), http.StatusOK, "register")
	return k, c
}

func TestPasskeySignInRefusesACounterGoingBack(t *testing.T) {
	h, _ := newPasskeyServer(t)
	k, _ := registered(t, h)
	c := &pkClient{t: t, h: h}
	k.count = 5
	c.want(c.signIn(k), http.StatusOK, "counter 5")
	k.count = 3 // a copy of the key, behind the original
	c = &pkClient{t: t, h: h}
	c.want(c.signIn(k), http.StatusUnauthorized, "counter went back to 3")
	if got := c.apiStatus(); got != http.StatusUnauthorized {
		t.Fatalf("api after a refused sign-in: %d, want 401", got)
	}
	k.count = 6
	c.want(c.signIn(k), http.StatusOK, "counter 6: the refused sign-in stored nothing")
	// synced passkeys always report 0, and stay fine
	h2, _ := newPasskeyServer(t)
	k2, _ := registered(t, h2)
	c2 := &pkClient{t: t, h: h2}
	for i := range 2 {
		c2.want(c2.signIn(k2), http.StatusOK, fmt.Sprintf("synced sign-in %d", i))
	}
}

// Two sign-ins validated against the same stored count: the one that saves
// last mustn't lower the count, or a copied key could pass with it.
func TestPasskeyCounterNeverGoesDown(t *testing.T) {
	p, err := LoadPasskeys(filepath.Join(t.TempDir(), "passkeys.json"))
	if err != nil {
		t.Fatal(err)
	}
	cred := func(n uint32) webauthn.Credential {
		return webauthn.Credential{ID: []byte{1}, Authenticator: webauthn.Authenticator{SignCount: n}}
	}
	if err := p.add("key", cred(4), true); err != nil {
		t.Fatal(err)
	}
	if err := p.used(cred(6)); err != nil {
		t.Fatal(err)
	}
	if err := p.used(cred(5)); !errors.Is(err, errCounterBack) {
		t.Fatalf("a sign-in at 5 after 6: %v, want errCounterBack", err)
	}
	if got := p.user().creds[0].Authenticator.SignCount; got != 6 {
		t.Fatalf("stored count %d, want 6", got)
	}
	if !p.has(credID([]byte{1})) || p.has(credID([]byte{2})) {
		t.Fatal("has")
	}
}

// The host binary and the Docker container share passkeys.json: a passkey
// one adds can sign in to the other, and the other's next save keeps it.
func TestTwoProcessesSharePasskeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "passkeys.json")
	host, err := LoadPasskeys(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := host.add("first", webauthn.Credential{ID: []byte{1}}, true); err != nil {
		t.Fatal(err)
	}
	box, err := LoadPasskeys(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := host.add("second", webauthn.Credential{ID: []byte{2}}, false); err != nil {
		t.Fatal(err)
	}
	if !box.has(credID([]byte{2})) {
		t.Fatal("the other process doesn't see the new passkey")
	}
	if err := box.used(webauthn.Credential{ID: []byte{1}}); err != nil {
		t.Fatal(err)
	}
	if host.Count() != 2 {
		t.Fatalf("after the other's sign-in: %d passkeys, want 2", host.Count())
	}
	if err := host.remove(credID([]byte{2})); err != nil {
		t.Fatal(err)
	}
	if box.has(credID([]byte{2})) {
		t.Fatal("a removed passkey still counts in the other process")
	}
}

func TestSetupLinkAddsOnlyTheFirstPasskey(t *testing.T) {
	p, err := LoadPasskeys(filepath.Join(t.TempDir(), "passkeys.json"))
	if err != nil {
		t.Fatal(err)
	}
	// two setup browsers that both passed the earlier check, finishing together
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for i := range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- p.add(fmt.Sprint(i), webauthn.Credential{ID: []byte{byte(i)}}, true)
		}()
	}
	wg.Wait()
	close(errs)
	var ok, refused int
	for err := range errs {
		switch {
		case err == nil:
			ok++
		case errors.Is(err, errNotFirst):
			refused++
		default:
			t.Fatal(err)
		}
	}
	if ok != 1 || refused != 1 || p.Count() != 1 {
		t.Fatalf("ok %d refused %d count %d: want one passkey", ok, refused, p.Count())
	}
	// a signed-in browser adds more
	if err := p.add("more", webauthn.Credential{ID: []byte{9}}, false); err != nil || p.Count() != 2 {
		t.Fatalf("second passkey: %v, count %d", err, p.Count())
	}
}

func TestSignInPromptFloodCantBlockSignIn(t *testing.T) {
	h, _ := newPasskeyServer(t)
	k, signedIn := registered(t, h)
	flood := &pkClient{t: t, h: h}
	for range maxPending + 10 {
		flood.want(flood.do(http.MethodPost, pkHost, "/api/auth/login/begin", ""), http.StatusOK, "flood")
	}
	c := &pkClient{t: t, h: h}
	c.want(c.signIn(k), http.StatusOK, "sign in after a flood")
	// the flood didn't use up the register prompts either
	signedIn.begin("/api/auth/register/begin", `{"name":"another"}`)
}

// Who can sign in is a security change: adding and removing a passkey go
// into the audit log, by name.
func TestPasskeyChangesAreAudited(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "audit.log")
	h, _ := newPasskeyServerWith(t, "auditLog: "+logPath+"\n")
	_, c := registered(t, h)
	c.want(c.register(newSoftKey(t), "laptop"), http.StatusOK, "second passkey")
	var list struct {
		Passkeys []PasskeyInfo `json:"passkeys"`
	}
	if err := json.Unmarshal(c.do(http.MethodGet, pkHost, "/api/passkeys", "").Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	for _, k := range list.Passkeys {
		if k.Name == "laptop" {
			c.want(c.do(http.MethodPost, pkHost, "/api/passkeys/delete", `{"id":"`+k.ID+`"}`), http.StatusOK, "remove laptop")
		}
	}
	b, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	log := string(b)
	for _, want := range []string{`"action":"passkey added","changes":["key"]`, `"action":"passkey added","changes":["laptop"]`, `"action":"passkey removed","changes":["laptop"]`} {
		if !strings.Contains(log, want) {
			t.Errorf("audit log lacks %s:\n%s", want, log)
		}
	}
}

// passkeys.json linked from elsewhere stays a link when a passkey is saved.
func TestSavingKeepsASymlinkedPasskeyFile(t *testing.T) {
	dir := t.TempDir()
	real := filepath.Join(dir, "elsewhere.json")
	link := filepath.Join(dir, "passkeys.json")
	p, err := LoadPasskeys(real)
	if err != nil {
		t.Fatal(err)
	}
	if err := p.add("first", webauthn.Credential{ID: []byte{1}}, true); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	q, err := LoadPasskeys(link)
	if err != nil {
		t.Fatal(err)
	}
	if err := q.add("second", webauthn.Credential{ID: []byte{2}}, false); err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Lstat(link); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("passkeys.json is no longer a link (%v)", err)
	}
	if p.Count() != 2 {
		t.Fatalf("the linked file has %d passkeys, want 2", p.Count())
	}
}
