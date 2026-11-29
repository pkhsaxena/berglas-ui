package server

// Passkey sign-in for the browser version.
//
// The browser version can run all the time (in a container, say) and be
// opened from a bookmark. A per-launch token would sign the browser out on
// every restart, so with passkeys on:
//
//   - The ui lives at http://berglas-ui.localhost:<port>. Browsers send any
//     *.localhost name to this machine, and a passkey belongs to its exact
//     site name, so berglas-ui's passkeys never mix with other localhost ones.
//   - Signing in is a passkey check (Touch ID, Windows Hello…). It gives the
//     browser a random session id in an HttpOnly SameSite=Strict cookie; the
//     sessions live in memory, so a restart signs everyone out.
//   - The per-launch token only registers the first passkey: while none is
//     registered, the core prints a one-time link with it. Once a passkey
//     exists the token opens nothing, and the core prints no link.
//   - The passkeys' public halves live in passkeys.json next to the config.
//     Nothing in it lets anyone sign in, but anyone who can write it can add a
//     key of their own, so the core refuses a file others can write.

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
)

// PasskeyHost is the site name passkeys belong to.
const PasskeyHost = "berglas-ui.localhost"

const (
	// sessionTTL is how long a passkey sign-in lasts (and the core's restart).
	sessionTTL = 12 * time.Hour
	// setupTTL is how long the setup link's session may take to register.
	setupTTL = 30 * time.Minute
	// ceremonyTTL is how long the browser has to answer a passkey prompt.
	ceremonyTTL = 5 * time.Minute
	// maxPending caps unfinished prompts of each kind (sign-in, register)
	// held in memory. A full sign-in list drops its oldest: anyone can start
	// one, so refusing would let a flood block the real sign-in.
	maxPending = 64
	maxNameLen = 64
)

// ---------------------------------------------------------------- the file

// Passkeys holds the registered passkeys and writes them to disk. Other
// processes may share the file (the mac app's binary, the Docker container):
// every use re-reads it when it changed on disk, so a passkey added or
// removed by one counts in the others and isn't written over.
type Passkeys struct {
	path string
	mu   sync.Mutex
	data passkeyFile
	// seen is the file as last read or written here (nil: none on disk yet)
	seen os.FileInfo
	// stale: the file changed on disk but can't be used; saving is refused
	stale error
}

type passkeyFile struct {
	// UserID is the passkeys' random user handle; one user per install.
	UserID   []byte          `json:"userID"`
	Passkeys []storedPasskey `json:"passkeys"`
}

type storedPasskey struct {
	Name       string              `json:"name"`
	Created    time.Time           `json:"created"`
	LastUsed   time.Time           `json:"lastUsed,omitzero"`
	Credential webauthn.Credential `json:"credential"`
}

// PasskeyInfo is what the ui sees of a passkey.
type PasskeyInfo struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Created  time.Time `json:"created"`
	LastUsed time.Time `json:"lastUsed,omitzero"`
	// Synced: the passkey can sync to other devices (iCloud Keychain…).
	Synced bool `json:"synced"`
}

// LoadPasskeys reads path, or starts empty when it doesn't exist yet. It
// refuses a file that other users can write, or one it can't parse.
func LoadPasskeys(path string) (*Passkeys, error) {
	p := &Passkeys{path: path}
	data, fi, err := readPasskeys(path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		id := make([]byte, 32)
		if _, err := rand.Read(id); err != nil {
			return nil, err
		}
		p.data.UserID = id
		return p, nil
	case err != nil:
		return nil, err
	}
	p.data, p.seen = data, fi
	return p, nil
}

// readPasskeys reads and checks the file, and the details of the very file it read.
func readPasskeys(path string) (passkeyFile, os.FileInfo, error) {
	var data passkeyFile
	h, err := os.Open(path)
	if err != nil {
		return data, nil, err
	}
	defer h.Close()
	fi, err := h.Stat()
	if err != nil {
		return data, nil, err
	}
	if fi.Mode().Perm()&0o022 != 0 {
		return data, nil, fmt.Errorf("%s can be changed by other users (mode %v): anyone who can write it can add a passkey. Run: chmod 600 %s", path, fi.Mode().Perm(), path)
	}
	b, err := io.ReadAll(h)
	if err != nil {
		return data, nil, err
	}
	if err := json.Unmarshal(b, &data); err != nil {
		return data, nil, fmt.Errorf("read %s: %w (fix it, or delete it to register passkeys again)", path, err)
	}
	if len(data.UserID) == 0 {
		return data, nil, fmt.Errorf("read %s: no userID (delete it to register passkeys again)", path)
	}
	return data, fi, nil
}

// refreshLocked re-reads the file when another process changed it. One
// that changed but can't be used keeps the passkeys as they were here and
// makes saving fail until it's fixed. Holds p.mu.
func (p *Passkeys) refreshLocked() {
	fi, err := os.Stat(p.path)
	if errors.Is(err, os.ErrNotExist) {
		return // gone: the next save writes it again
	}
	if err == nil && p.seen != nil && os.SameFile(fi, p.seen) && fi.Size() == p.seen.Size() && fi.ModTime().Equal(p.seen.ModTime()) {
		return
	}
	data, fi, err := readPasskeys(p.path)
	if err != nil {
		p.stale = fmt.Errorf("%s changed on disk and can't be used: %w", p.path, err)
		return
	}
	p.data, p.seen, p.stale = data, fi, nil
}

// lockFresh takes p.mu with the file's latest contents; write: refuse when
// the file changed into something that can't be used.
func (p *Passkeys) lockFresh(write bool) error {
	p.mu.Lock()
	p.refreshLocked()
	if write && p.stale != nil {
		p.mu.Unlock()
		return p.stale
	}
	return nil
}

// Path is the file the passkeys are kept in.
func (p *Passkeys) Path() string { return p.path }

// Count is the number of registered passkeys.
func (p *Passkeys) Count() int {
	_ = p.lockFresh(false)
	defer p.mu.Unlock()
	return len(p.data.Passkeys)
}

func (p *Passkeys) list() []PasskeyInfo {
	_ = p.lockFresh(false)
	defer p.mu.Unlock()
	out := make([]PasskeyInfo, 0, len(p.data.Passkeys))
	for _, k := range p.data.Passkeys {
		out = append(out, PasskeyInfo{
			ID:       credID(k.Credential.ID),
			Name:     k.Name,
			Created:  k.Created,
			LastUsed: k.LastUsed,
			Synced:   k.Credential.Flags.BackupEligible,
		})
	}
	return out
}

// user is a snapshot of the one webauthn user and its credentials.
func (p *Passkeys) user() *passkeyUser {
	_ = p.lockFresh(false)
	defer p.mu.Unlock()
	u := &passkeyUser{id: p.data.UserID}
	for _, k := range p.data.Passkeys {
		c := k.Credential
		// a warning stored by an older version: only this sign-in's counts
		c.Authenticator.CloneWarning = false
		u.creds = append(u.creds, c)
	}
	return u
}

// add saves a new passkey. first: it comes from the setup link, which may
// only add the first one; checked here, under the lock, so two setup
// browsers finishing at once can't both add one.
func (p *Passkeys) add(name string, c webauthn.Credential, first bool) error {
	if err := p.lockFresh(true); err != nil {
		return err
	}
	defer p.mu.Unlock()
	if first && len(p.data.Passkeys) > 0 {
		return errNotFirst
	}
	now := time.Now().UTC()
	next := append(append([]storedPasskey(nil), p.data.Passkeys...), storedPasskey{Name: name, Created: now, LastUsed: now, Credential: c})
	return p.saveLocked(next)
}

// used records a sign-in: the authenticator's new counters and the time.
// A key that counts its uses must report more than the stored count, checked
// here under the lock: two sign-ins validated against the same stored count
// can't both pass, or lower it, so a copied key can't slip in between.
func (p *Passkeys) used(c webauthn.Credential) error {
	if err := p.lockFresh(true); err != nil {
		return err
	}
	defer p.mu.Unlock()
	next := append([]storedPasskey(nil), p.data.Passkeys...)
	for i := range next {
		if bytes.Equal(next[i].Credential.ID, c.ID) {
			had, now := next[i].Credential.Authenticator.SignCount, c.Authenticator.SignCount
			if (had != 0 || now != 0) && now <= had {
				return errCounterBack
			}
			next[i].Credential.Authenticator = c.Authenticator
			next[i].Credential.Flags = c.Flags
			next[i].LastUsed = time.Now().UTC()
			return p.saveLocked(next)
		}
	}
	return errors.New("passkey not found")
}

var (
	errNoPasskey   = errors.New("no such passkey")
	errLastPasskey = errors.New("this is the only passkey: add another one first, so you can still sign in")
	errNotFirst    = errors.New("a passkey is already registered: sign in with it to add more")
	errCounterBack = errors.New("this passkey's use counter went backwards, which can mean it was copied. Sign in with another passkey, and remove this one in Settings if you can't explain it.")
)

// has reports whether the passkey with this id is registered.
func (p *Passkeys) has(id string) bool {
	_ = p.lockFresh(false)
	defer p.mu.Unlock()
	for _, k := range p.data.Passkeys {
		if credID(k.Credential.ID) == id {
			return true
		}
	}
	return false
}

func (p *Passkeys) remove(id string) error {
	if err := p.lockFresh(true); err != nil {
		return err
	}
	defer p.mu.Unlock()
	next := make([]storedPasskey, 0, len(p.data.Passkeys))
	for _, k := range p.data.Passkeys {
		if credID(k.Credential.ID) != id {
			next = append(next, k)
		}
	}
	if len(next) == len(p.data.Passkeys) {
		return errNoPasskey
	}
	if len(next) == 0 {
		return errLastPasskey
	}
	return p.saveLocked(next)
}

// saveLocked writes list to disk and only then keeps it, so memory never
// claims a passkey the file doesn't have. Holds p.mu.
func (p *Passkeys) saveLocked(list []storedPasskey) error {
	data := passkeyFile{UserID: p.data.UserID, Passkeys: list}
	b, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	// a file linked from elsewhere is written where the link points, so it stays a link
	target := p.path
	if t, err := filepath.EvalSymlinks(p.path); err == nil {
		target = t
	}
	dir := filepath.Dir(target)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".passkeys-*.json")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp) // a no-op after the rename
	if _, err := f.Write(append(b, '\n')); err != nil {
		f.Close()
		return err
	}
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		return err
	}
	p.data = data
	if fi, err := os.Stat(p.path); err == nil {
		p.seen = fi
	}
	return nil
}

func credID(id []byte) string { return base64.RawURLEncoding.EncodeToString(id) }

type passkeyUser struct {
	id    []byte
	creds []webauthn.Credential
}

func (u *passkeyUser) WebAuthnID() []byte                         { return u.id }
func (u *passkeyUser) WebAuthnName() string                       { return "berglas-ui" }
func (u *passkeyUser) WebAuthnDisplayName() string                { return "berglas-ui" }
func (u *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

// ---------------------------------------------------------------- sessions

type session struct {
	expires time.Time
	// setup: opened from the setup link; may only register a passkey
	setup bool
	// cred is the passkey that signed this session in (empty for setup)
	cred string
}

type ceremony struct {
	data     webauthn.SessionData
	register bool
	name     string // the new passkey's name, for registration
	session  string // who asked to register
	expires  time.Time
}

// signIn holds the sessions and the passkey prompts in progress.
type signIn struct {
	mu         sync.Mutex
	sessions   map[string]session
	ceremonies map[string]ceremony
}

func newSignIn() *signIn {
	return &signIn{sessions: map[string]session{}, ceremonies: map[string]ceremony{}}
}

func randomID() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand never fails on supported platforms
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func (si *signIn) newSession(s session) string {
	si.mu.Lock()
	defer si.mu.Unlock()
	now := time.Now()
	for id, old := range si.sessions {
		if now.After(old.expires) {
			delete(si.sessions, id)
		}
	}
	id := randomID()
	si.sessions[id] = s
	return id
}

func (si *signIn) session(id string) (session, bool) {
	if id == "" {
		return session{}, false
	}
	si.mu.Lock()
	defer si.mu.Unlock()
	s, ok := si.sessions[id]
	if !ok || time.Now().After(s.expires) {
		delete(si.sessions, id)
		return session{}, false
	}
	return s, true
}

func (si *signIn) drop(id string) {
	si.mu.Lock()
	defer si.mu.Unlock()
	delete(si.sessions, id)
}

// dropAll ends every session, setup ones too, and says how many there were.
func (si *signIn) dropAll() int {
	si.mu.Lock()
	defer si.mu.Unlock()
	n := len(si.sessions)
	clear(si.sessions)
	return n
}

// dropCred signs out every browser a removed passkey signed in.
func (si *signIn) dropCred(cred string) {
	si.mu.Lock()
	defer si.mu.Unlock()
	for id, s := range si.sessions {
		if s.cred == cred {
			delete(si.sessions, id)
		}
	}
}

func (si *signIn) dropSetup() {
	si.mu.Lock()
	defer si.mu.Unlock()
	for id, s := range si.sessions {
		if s.setup {
			delete(si.sessions, id)
		}
	}
}

func (si *signIn) start(c ceremony) (string, error) {
	si.mu.Lock()
	defer si.mu.Unlock()
	now := time.Now()
	n, oldest := 0, ""
	for id, old := range si.ceremonies {
		switch {
		case now.After(old.expires):
			delete(si.ceremonies, id)
		case old.register == c.register:
			n++
			if oldest == "" || old.expires.Before(si.ceremonies[oldest].expires) {
				oldest = id
			}
		}
	}
	if n >= maxPending {
		if c.register {
			// only a signed-in browser (or the setup link) can start these
			return "", errors.New("too many passkey prompts open; wait a few minutes")
		}
		delete(si.ceremonies, oldest)
	}
	id := randomID()
	si.ceremonies[id] = c
	return id, nil
}

// take returns a prompt once; a second answer to it finds nothing.
func (si *signIn) take(id string) (ceremony, bool) {
	si.mu.Lock()
	defer si.mu.Unlock()
	c, ok := si.ceremonies[id]
	delete(si.ceremonies, id)
	if !ok || time.Now().After(c.expires) {
		return ceremony{}, false
	}
	return c, true
}

// ---------------------------------------------------------------- http

// passkeyHost reports whether r came in on the passkeys' site name.
func passkeyHost(r *http.Request) bool {
	h, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		h = r.Host
	}
	return strings.EqualFold(h, PasskeyHost)
}

// canonicalHost sends page loads on localhost, 127.0.0.1 or ::1 to
// berglas-ui.localhost on the same port, where passkeys work. API calls are
// left alone; without the cookie, which belongs to that name, they get 401.
func canonicalHost(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) && !strings.HasPrefix(r.URL.Path, "/api/") && !passkeyHost(r) {
			_, port, err := net.SplitHostPort(r.Host)
			if err == nil {
				http.Redirect(w, r, "http://"+net.JoinHostPort(PasskeyHost, port)+r.URL.RequestURI(), http.StatusTemporaryRedirect)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) webAuthn(r *http.Request) (*webauthn.WebAuthn, error) {
	if !passkeyHost(r) {
		return nil, fmt.Errorf("passkeys only work at http://%s — open berglas-ui there", PasskeyHost)
	}
	return webauthn.New(&webauthn.Config{
		RPID:          PasskeyHost,
		RPDisplayName: "berglas-ui",
		// r.Host passed loopbackHost and is berglas-ui.localhost; its port is
		// the one the browser used, which in a container can differ from ours.
		RPOrigins: []string{"http://" + r.Host},
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			ResidentKey:      protocol.ResidentKeyRequirementRequired,
			UserVerification: protocol.VerificationRequired,
		},
		AttestationPreference: protocol.PreferNoAttestation,
	})
}

func (s *Server) sessionFrom(r *http.Request) (string, session, bool) {
	c, err := r.Cookie(s.cookieName(r))
	if err != nil {
		return "", session{}, false
	}
	sess, ok := s.signIn.session(c.Value)
	return c.Value, sess, ok
}

func (s *Server) setSessionCookie(w http.ResponseWriter, r *http.Request, id string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name:     s.cookieName(r),
		Value:    id,
		Path:     "/",
		MaxAge:   int(ttl / time.Second),
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	})
}

// GET /api/auth/state: what the ui should show before it is signed in. Open
// to anyone who passes the host and origin checks; it holds no secrets.
func (s *Server) handleAuthState(w http.ResponseWriter, r *http.Request) {
	out := struct {
		Passkeys   bool   `json:"passkeys"`
		Registered int    `json:"registered"`
		SignedIn   bool   `json:"signedIn"`
		Setup      bool   `json:"setup"`
		Host       string `json:"host,omitempty"`
		File       string `json:"file,omitempty"`
	}{}
	if s.Passkeys == nil {
		out.SignedIn = s.tokenOK(s.requestToken(r))
		writeJSON(w, http.StatusOK, out)
		return
	}
	out.Passkeys = true
	out.Registered = s.Passkeys.Count()
	out.Host = PasskeyHost
	if _, sess, ok := s.sessionFrom(r); ok {
		out.Setup = sess.setup
		out.SignedIn = !sess.setup
	}
	if out.SignedIn {
		out.File = s.Passkeys.Path()
	}
	writeJSON(w, http.StatusOK, out)
}

// POST /api/auth/login/begin: a challenge for any registered passkey.
func (s *Server) handleLoginBegin(w http.ResponseWriter, r *http.Request) {
	wa, err := s.webAuthn(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "wrong_host", err.Error())
		return
	}
	if s.Passkeys.Count() == 0 {
		writeError(w, http.StatusConflict, "no_passkeys", "no passkey is registered yet: open the setup link the core printed")
		return
	}
	opts, data, err := wa.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "passkey", err.Error())
		return
	}
	id, err := s.signIn.start(ceremony{data: *data, expires: time.Now().Add(ceremonyTTL)})
	if err != nil {
		writeError(w, http.StatusTooManyRequests, "busy", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "options": opts.Response})
}

// POST /api/auth/login/finish?id=…: checks the signed challenge, then signs
// this browser in.
func (s *Server) handleLoginFinish(w http.ResponseWriter, r *http.Request) {
	wa, err := s.webAuthn(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "wrong_host", err.Error())
		return
	}
	c, ok := s.signIn.take(r.URL.Query().Get("id"))
	if !ok || c.register {
		writeError(w, http.StatusBadRequest, "expired", "the passkey prompt expired; try again")
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBody(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		writeError(w, http.StatusBadRequest, "passkey", "couldn't read the passkey's answer: "+err.Error())
		return
	}
	user := s.Passkeys.user()
	_, cred, err := wa.ValidatePasskeyLogin(func(_, userHandle []byte) (webauthn.User, error) {
		if !bytes.Equal(userHandle, user.id) {
			return nil, errors.New("this passkey belongs to another berglas-ui install")
		}
		return user, nil
	}, c.data, parsed)
	if err != nil {
		s.log.Warn("passkey sign-in refused", "err", err)
		writeError(w, http.StatusUnauthorized, "passkey", "that passkey isn't registered here")
		return
	}
	if cred.Authenticator.CloneWarning {
		// the key's use counter didn't go up: two copies of it may exist
		s.log.Warn("passkey sign-in refused: its use counter went backwards, so it may have been copied", "passkey", credID(cred.ID))
		writeError(w, http.StatusUnauthorized, "passkey", "this passkey's use counter went backwards, which can mean it was copied. Sign in with another passkey, and remove this one in Settings if you can't explain it.")
		return
	}
	if err := s.Passkeys.used(*cred); err != nil {
		if errors.Is(err, errCounterBack) {
			s.log.Warn("passkey sign-in refused: its use counter went backwards, so it may have been copied", "passkey", credID(cred.ID))
			writeError(w, http.StatusUnauthorized, "passkey", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "passkey", "signed in, but couldn't save "+s.Passkeys.Path()+": "+err.Error())
		return
	}
	if old, _, ok := s.sessionFrom(r); ok {
		s.signIn.drop(old)
	}
	id := s.signIn.newSession(session{expires: time.Now().Add(sessionTTL), cred: credID(cred.ID)})
	// removing a passkey removes it, then drops its sessions: if it went
	// after used() above, that drop may have run before this session existed
	if !s.Passkeys.has(credID(cred.ID)) {
		s.signIn.drop(id)
		writeError(w, http.StatusUnauthorized, "passkey", "that passkey was just removed")
		return
	}
	s.setSessionCookie(w, r, id, sessionTTL)
	s.log.Info("signed in with a passkey")
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// POST /api/auth/register/begin {name}: needs the setup link's session (the
// first passkey) or a signed-in one (more passkeys).
func (s *Server) handleRegisterBegin(w http.ResponseWriter, r *http.Request) {
	wa, err := s.webAuthn(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "wrong_host", err.Error())
		return
	}
	sid, sess, ok := s.sessionFrom(r)
	if !ok || (sess.setup && s.Passkeys.Count() > 0) {
		writeError(w, http.StatusUnauthorized, "unauthorized", "sign in first")
		return
	}
	var in struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &in) {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len(name) > maxNameLen {
		writeError(w, http.StatusBadRequest, "invalid", fmt.Sprintf("give the passkey a name of 1 to %d characters", maxNameLen))
		return
	}
	user := s.Passkeys.user()
	var exclude []protocol.CredentialDescriptor
	for i := range user.creds {
		exclude = append(exclude, user.creds[i].Descriptor())
	}
	opts, data, err := wa.BeginRegistration(user, webauthn.WithExclusions(exclude))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "passkey", err.Error())
		return
	}
	id, err := s.signIn.start(ceremony{data: *data, register: true, name: name, session: sid, expires: time.Now().Add(ceremonyTTL)})
	if err != nil {
		writeError(w, http.StatusTooManyRequests, "busy", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "options": opts.Response})
}

// POST /api/auth/register/finish?id=…: saves the new passkey. The setup
// link's session becomes a signed-in one, and the setup link stops working.
func (s *Server) handleRegisterFinish(w http.ResponseWriter, r *http.Request) {
	wa, err := s.webAuthn(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "wrong_host", err.Error())
		return
	}
	sid, sess, ok := s.sessionFrom(r)
	c, found := s.signIn.take(r.URL.Query().Get("id"))
	if !found || !c.register {
		writeError(w, http.StatusBadRequest, "expired", "the passkey prompt expired; try again")
		return
	}
	if !ok || sid != c.session || (sess.setup && s.Passkeys.Count() > 0) {
		writeError(w, http.StatusUnauthorized, "unauthorized", "sign in first")
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBody(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		writeError(w, http.StatusBadRequest, "passkey", "couldn't read the new passkey: "+err.Error())
		return
	}
	cred, err := wa.CreateCredential(s.Passkeys.user(), c.data, parsed)
	if err != nil {
		writeError(w, http.StatusBadRequest, "passkey", "the new passkey didn't check out: "+err.Error())
		return
	}
	if err := s.Passkeys.add(c.name, *cred, sess.setup); err != nil {
		if errors.Is(err, errNotFirst) {
			writeError(w, http.StatusConflict, "registered", err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "passkey", "couldn't save "+s.Passkeys.Path()+": "+err.Error())
		return
	}
	s.log.Info("passkey registered", "name", c.name, "file", s.Passkeys.Path())
	// who can sign in changed: on record
	auditErr := s.record(r.Context(), auditEntry{Action: "passkey added", Changes: []string{c.name}}, nil)
	if sess.setup {
		// the first passkey exists: no setup session is needed any more
		s.signIn.dropSetup()
		id := s.signIn.newSession(session{expires: time.Now().Add(sessionTTL), cred: credID(cred.ID)})
		s.setSessionCookie(w, r, id, sessionTTL)
	}
	writeOK(w, map[string]any{"ok": true}, auditErr)
}

// POST /api/auth/signout: signing out, and the browser's lock (which ends
// the session so nothing can call the api until a passkey unlocks it).
func (s *Server) handleSignOut(w http.ResponseWriter, r *http.Request) {
	var req struct {
		// Everywhere ends every browser's session, not just this one: Lock now
		// sends it, so nothing can read secrets until a passkey unlocks again.
		Everywhere bool `json:"everywhere"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid", "bad json body: "+err.Error())
		return
	}
	// only a signed-in browser may sign the others out
	if id, sess, ok := s.sessionFrom(r); ok {
		if req.Everywhere && !sess.setup {
			n := s.signIn.dropAll()
			s.log.Info("signed out everywhere (lock)", "sessions", n)
		} else {
			s.signIn.drop(id)
			s.log.Info("signed out (sign-out or lock)")
		}
	}
	s.setSessionCookie(w, r, "", -time.Second)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// GET /api/passkeys (signed in)
func (s *Server) handlePasskeyList(w http.ResponseWriter, r *http.Request) {
	if s.Passkeys == nil {
		writeError(w, http.StatusNotFound, "not_found", "passkeys are off")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"passkeys": s.Passkeys.list(), "file": s.Passkeys.Path()})
}

// POST /api/passkeys/delete {id} (signed in). Signs out the browsers it
// signed in. The last passkey can't go: nothing could sign in after it.
func (s *Server) handlePasskeyDelete(w http.ResponseWriter, r *http.Request) {
	if s.Passkeys == nil {
		writeError(w, http.StatusNotFound, "not_found", "passkeys are off")
		return
	}
	var in struct {
		ID string `json:"id"`
	}
	if !decode(w, r, &in) {
		return
	}
	name := in.ID
	for _, k := range s.Passkeys.list() {
		if k.ID == in.ID {
			name = k.Name
		}
	}
	if err := s.Passkeys.remove(in.ID); err != nil {
		code := http.StatusInternalServerError
		switch {
		case errors.Is(err, errNoPasskey):
			code = http.StatusNotFound
		case errors.Is(err, errLastPasskey):
			code = http.StatusConflict
		}
		writeError(w, code, "passkey", err.Error())
		return
	}
	s.signIn.dropCred(in.ID)
	s.log.Info("passkey removed", "file", s.Passkeys.Path())
	// who can sign in changed: on record
	auditErr := s.record(r.Context(), auditEntry{Action: "passkey removed", Changes: []string{name}}, nil)
	writeOK(w, map[string]any{"passkeys": s.Passkeys.list(), "file": s.Passkeys.Path()}, auditErr)
}
