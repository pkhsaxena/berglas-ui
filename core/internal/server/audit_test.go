package server

import (
	"context"
	"testing"
	"time"

	"berglas-ui/core/internal/gcpauth"
)

func TestAuditActor(t *testing.T) {
	ctx := context.Background()

	// impersonating: the service account acts, and Google isn't asked
	asked := 0
	s := &Server{Auth: gcpauth.Auth{Impersonate: "deploy@example-project.iam.gserviceaccount.com"}}
	s.audit.ask = func(context.Context) string { asked++; return "" }
	if got := s.actorFor(ctx); got != "deploy@example-project.iam.gserviceaccount.com" || asked != 0 {
		t.Fatalf("impersonating: actor %q after %d lookups", got, asked)
	}

	// your own login: a failed lookup isn't repeated on every write
	s = &Server{}
	s.audit.ask = func(context.Context) string { asked++; return "" }
	for i := 0; i < 3; i++ {
		s.actorFor(ctx)
	}
	if asked != 1 {
		t.Fatalf("a failed lookup was made %d times in a row, want 1", asked)
	}
	// once the retry time has passed, it's asked again and the answer kept
	s.audit.failed = time.Now().Add(-actorRetry)
	s.audit.ask = func(context.Context) string { asked++; return "you@example.com" }
	if got := s.actorFor(ctx); got != "you@example.com" {
		t.Fatalf("actor %q, want you@example.com", got)
	}
	s.actorFor(ctx)
	if asked != 2 {
		t.Fatalf("%d lookups, want the answer kept after the second", asked)
	}
}
