package server

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A browser that leaves mid-request (a reload) cancels it; the store then
// fails with the context's error. That is logged quietly, not as a failure.
func TestFailIgnoresARequestTheBrowserLeft(t *testing.T) {
	var logs bytes.Buffer
	s := &Server{log: slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))}
	started, failed := make(chan struct{}), make(chan struct{})
	// over real HTTP: net/http cancels the request's context when the client hangs up
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(failed)
		close(started)
		<-r.Context().Done() // a slow Google call, ended by the cancel
		s.fail(w, r, r.Context().Err())
	}))
	defer srv.Close()

	ctx, hangUp := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/secrets", nil)
	go func() {
		<-started
		hangUp()
	}()
	if _, err := http.DefaultClient.Do(req); !errors.Is(err, context.Canceled) {
		t.Fatalf("client: %v", err)
	}
	select {
	case <-failed:
	case <-time.After(5 * time.Second):
		t.Fatal("the handler never saw the cancel")
	}
	if got := logs.String(); strings.Contains(got, "request failed") || !strings.Contains(got, "request canceled by the browser") {
		t.Errorf("logs: %s", got)
	}
}

// A failure while the browser still waits keeps its warning and its status,
// even when it is a cancel from somewhere else (a Google client's own).
func TestFailStillReportsRealFailures(t *testing.T) {
	var logs bytes.Buffer
	s := &Server{log: slog.New(slog.NewTextHandler(&logs, nil))}
	rec := httptest.NewRecorder()
	s.fail(rec, httptest.NewRequest(http.MethodGet, "/api/secrets", nil), context.Canceled)
	if rec.Code != http.StatusBadGateway || !strings.Contains(logs.String(), "request failed") {
		t.Errorf("status %d, logs: %s", rec.Code, logs.String())
	}
}
