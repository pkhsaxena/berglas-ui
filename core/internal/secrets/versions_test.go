package secrets

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/GoogleCloudPlatform/berglas/v2/pkg/berglas"
	"google.golang.org/api/option"
)

// TestVersionsWithoutPrefetchDownloadsNothing: the watcher lists versions
// every few minutes and never reads the value, so it mustn't start the
// download of the newest one that Versions does for a reveal.
func TestVersionsWithoutPrefetchDownloadsNothing(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/storage/v1/b/bkt/o" {
			http.Error(w, r.Method+" "+r.URL.String(), http.StatusNotImplemented)
			return
		}
		meta := map[string]string{berglas.MetadataIDKey: "1"}
		json.NewEncoder(w).Encode(map[string]any{"kind": "storage#objects", "items": []map[string]any{
			{"bucket": "bkt", "name": "db", "generation": "3", "metadata": meta},
			{"bucket": "bkt", "name": "db", "generation": "5", "metadata": meta},
		}})
	}))
	defer srv.Close()
	c, err := berglas.New(context.Background(), option.WithEndpoint(srv.URL+"/storage/v1/"), option.WithoutAuthentication())
	if err != nil {
		t.Fatal(err)
	}
	var fetched atomic.Int32
	f := &fastReader{pending: map[string]*prefetch{}, fetch: func(context.Context, string, string, int64) (*sealed, error) {
		fetched.Add(1)
		return nil, context.Canceled
	}}
	svc := &Service{client: c, fast: f}
	ref := Ref{Backend: Storage, Parent: "bkt", Name: "db"}

	v, err := svc.Versions(WithoutPrefetch(context.Background()), ref)
	if err != nil || len(v) != 2 || v[0].Generation != 5 {
		t.Fatalf("versions %v, %v", v, err)
	}
	f.mu.Lock()
	n := len(f.pending)
	f.mu.Unlock()
	if n != 0 || fetched.Load() != 0 {
		t.Fatalf("without prefetch: %d prefetches, %d downloads", n, fetched.Load())
	}

	// a plain Versions (the versions list in the ui) still prefetches
	if _, err := svc.Versions(context.Background(), ref); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	p := f.pending[pkey("bkt", "db", 5)]
	f.mu.Unlock()
	if p == nil {
		t.Fatal("a plain Versions no longer prefetches the newest version")
	}
	<-p.done
}
