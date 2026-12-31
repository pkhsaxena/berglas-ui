package server

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"sync"
	"unicode/utf8"

	"berglas-ui/core/internal/envfile"
	"berglas-ui/core/internal/secrets"
)

// The drift route compares the keys of several .env secrets (say one
// service's dev, staging and prod) without sending any value to the ui: each
// value becomes a fingerprint, an HMAC under a key that exists only in this
// process. Equal values get equal fingerprints within one run, so the ui can
// show "same as dev" or "missing", but a fingerprint can't be checked against
// a guessed value outside the core, and it changes every run.

// maxDriftSecrets bounds one request: a service rarely has more environments.
const maxDriftSecrets = 12

// driftKey is the process's fingerprint key, made on first use.
var driftKey = sync.OnceValue(func() []byte {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		panic("drift: no randomness: " + err.Error())
	}
	return k
})

func fingerprint(v string) string {
	m := hmac.New(sha256.New, driftKey())
	m.Write([]byte(v))
	return hex.EncodeToString(m.Sum(nil))[:16]
}

type driftKeyInfo struct {
	Key string `json:"key"`
	// FP fingerprints the value without surrounding quotes, so "x" and x
	// match; Exact fingerprints it as written, to tell quote-only changes.
	FP    string `json:"fp"`
	Exact string `json:"exact"`
	Empty bool   `json:"empty,omitempty"`
}

type driftSecret struct {
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
	// Env is false when the value isn't a .env file; Value then fingerprints the whole value
	Env   bool           `json:"env"`
	Keys  []driftKeyInfo `json:"keys,omitempty"`
	Value string         `json:"value,omitempty"`
	Error string         `json:"error,omitempty"`
}

// envKeys parses a .env text the way the ui does (envfile.Parse) and
// fingerprints each value.
func envKeys(text string) (keys []driftKeyInfo, ok bool) {
	pairs, ok := envfile.Parse(text)
	for _, p := range pairs {
		v := envfile.StripQuotes(p.Raw)
		keys = append(keys, driftKeyInfo{Key: p.Key, FP: fingerprint(v), Exact: fingerprint(p.Raw), Empty: v == ""})
	}
	return keys, ok
}

func (s *Server) handleDrift(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Backend secrets.Backend `json:"backend"`
		Parent  string          `json:"parent"`
		Names   []string        `json:"names"`
	}
	if !decode(w, r, &in) {
		return
	}
	if len(in.Names) == 0 || len(in.Names) > maxDriftSecrets {
		writeError(w, http.StatusBadRequest, "invalid", "compare 1 to 12 secrets at a time")
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	out := make([]driftSecret, len(in.Names))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i, name := range in.Names {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			out[i] = s.driftOne(ctx, secrets.Ref{Backend: in.Backend, Parent: in.Parent, Name: name})
		}()
	}
	wg.Wait()
	writeJSON(w, http.StatusOK, map[string]any{"secrets": out})
}

func (s *Server) driftOne(ctx context.Context, ref secrets.Ref) driftSecret {
	d := driftSecret{Name: ref.Name}
	sec, err := s.svc.Read(ctx, ref)
	if err != nil {
		// the message names the secret and the cause, never a value
		d.Error = err.Error()
		return d
	}
	d.Version = versionOf(sec)
	text := string(sec.Plaintext)
	if utf8.ValidString(text) {
		d.Keys, d.Env = envKeys(text)
	}
	if !d.Env {
		d.Keys = nil
		d.Value = fingerprint(text)
	}
	return d
}
