package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"berglas-ui/core/internal/secrets"
)

// auditEntry is one line of the audit log. It never holds secret values.
type auditEntry struct {
	Time    time.Time `json:"time"`
	Actor   string    `json:"actor,omitempty"`
	Action  string    `json:"action"`
	Backend string    `json:"backend,omitempty"` // empty for a settings change
	Parent  string    `json:"parent,omitempty"`
	Name    string    `json:"name,omitempty"`
	Version string    `json:"version,omitempty"` // the version a write created
	Members []string  `json:"members,omitempty"` // grant / revoke
	Path    string    `json:"path,omitempty"`    // export: the file written
	Changes []string  `json:"changes,omitempty"` // settings: "name: old → new"
	Request string    `json:"request,omitempty"` // refused: the request the core turned down
	Result  string    `json:"result"`            // ok | error
	Error   string    `json:"error,omitempty"`
	Warning string    `json:"warning,omitempty"` // ok, but a step after the write failed
}

type auditor struct {
	mu     sync.Mutex
	actor  string    // cached account email; "" until known
	failed time.Time // when asking Google last came back empty
	// ask finds the account's email (askActor); tests replace it
	ask func(context.Context) string
}

// actorRetry is how long a failed lookup of the actor is remembered, so
// every write doesn't wait on the same failing calls.
const actorRetry = time.Minute

// actorFor returns the acting account's email. When the core impersonates a
// service account, that account is the actor and needs no lookup (Google's
// tokeninfo has no email for an impersonated token). Otherwise Google is
// asked once; a failure is retried after actorRetry.
func (s *Server) actorFor(ctx context.Context) string {
	if s.Demo {
		return "demo"
	}
	if sa := s.auth().Impersonate; sa != "" {
		return sa
	}
	s.audit.mu.Lock()
	defer s.audit.mu.Unlock()
	if s.audit.actor == "" && time.Since(s.audit.failed) >= actorRetry {
		ask := s.audit.ask
		if ask == nil {
			ask = s.askActor
		}
		if s.audit.actor = ask(ctx); s.audit.actor == "" {
			s.audit.failed = time.Now()
		}
	}
	return s.audit.actor
}

// askActor asks Google which account the core's credentials belong to; "" if
// that can't be told.
func (s *Server) askActor(ctx context.Context) string {
	ts, _, err := s.auth().TokenSource(ctx)
	if err != nil {
		return ""
	}
	tok, err := ts.Token()
	if err != nil {
		return ""
	}
	return tokenEmail(ctx, tok.AccessToken)
}

// record appends e to the configured audit log, if any. It returns "" or a
// message saying the write could not be logged; callers pass that on to the
// ui, since the secret write itself already happened.
func (s *Server) record(ctx context.Context, e auditEntry, opErr error) string {
	return s.recordTo(ctx, s.cfg.Get().Settings().AuditLog, e, opErr)
}

// recordTo is record for a given log file ("" for none).
func (s *Server) recordTo(ctx context.Context, path string, e auditEntry, opErr error) string {
	if path == "" {
		return ""
	}
	e.Time = time.Now().UTC()
	e.Actor = s.actorFor(ctx)
	e.Result = "ok"
	if opErr != nil {
		e.Result, e.Error = "error", opErr.Error()
	}
	line, err := json.Marshal(e)
	if err == nil {
		err = appendLine(path, line)
	}
	if err != nil {
		s.log.Error("audit log write failed", "path", path, "err", err)
		return fmt.Sprintf("the %s was not written to the audit log (%s): %v", e.Action, path, err)
	}
	return ""
}

func appendLine(path string, line []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

func versionOf(s secrets.Secret) string {
	if s.Backend == secrets.Storage && s.Generation != 0 {
		return fmt.Sprint(s.Generation)
	}
	return s.Version
}
