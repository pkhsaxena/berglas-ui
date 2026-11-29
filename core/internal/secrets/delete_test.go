package secrets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"

	"cloud.google.com/go/storage"
	"google.golang.org/api/option"
)

// fakeGCS answers the JSON api's object listing and generation deletes.
type fakeGCS struct {
	mu      sync.Mutex
	objects map[string][]int64 // name -> generations
	failGen int64              // a delete of this generation answers 403
	deleted []int64
}

func (f *fakeGCS) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	const list = "/storage/v1/b/bkt/o"
	switch {
	case r.Method == http.MethodGet && r.URL.Path == list:
		var items []map[string]any
		for name, gens := range f.objects {
			if !strings.HasPrefix(name, r.URL.Query().Get("prefix")) {
				continue
			}
			for _, g := range gens {
				items = append(items, map[string]any{"bucket": "bkt", "name": name, "generation": fmt.Sprint(g)})
			}
		}
		json.NewEncoder(w).Encode(map[string]any{"kind": "storage#objects", "items": items})
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, list+"/"):
		name := strings.TrimPrefix(r.URL.Path, list+"/")
		gens := f.objects[name]
		if len(gens) == 0 {
			http.Error(w, `{"error":{"code":404,"message":"not found"}}`, http.StatusNotFound)
			return
		}
		live := slices.Max(gens)
		json.NewEncoder(w).Encode(map[string]any{"bucket": "bkt", "name": name, "generation": fmt.Sprint(live), "metageneration": "1",
			"updated": "2026-11-29T10:00:00Z", "metadata": map[string]string{"berglas-secret": "1", "berglas-kms-key": "projects/p/locations/global/keyRings/r/cryptoKeys/k"}})
	case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, list+"/"):
		var g int64
		fmt.Sscan(r.URL.Query().Get("generation"), &g)
		if g == f.failGen {
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{"code": 403, "message": "no storage.objects.delete"}})
			return
		}
		f.deleted = append(f.deleted, g)
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, r.Method+" "+r.URL.String(), http.StatusNotImplemented)
	}
}

func fakeStorage(t *testing.T, f *fakeGCS) *storage.Client {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	sc, err := storage.NewClient(context.Background(), option.WithEndpoint(srv.URL+"/storage/v1/"), option.WithoutAuthentication())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sc.Close() })
	return sc
}

func TestDeleteGenerationsReportsFailures(t *testing.T) {
	ctx := context.Background()

	// every generation goes, the newest last; a name sharing the prefix stays
	f := &fakeGCS{objects: map[string][]int64{"db": {7, 3, 5}, "db-old": {9}}}
	if err := deleteGenerations(ctx, fakeStorage(t, f), "bkt", "db"); err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(f.deleted) != "[3 5 7]" {
		t.Fatalf("deleted %v, want [3 5 7]", f.deleted)
	}

	// a refused delete is an error, not a success
	f = &fakeGCS{objects: map[string][]int64{"db": {3, 5, 7}}, failGen: 5}
	err := deleteGenerations(ctx, fakeStorage(t, f), "bkt", "db")
	if err == nil || !strings.Contains(err.Error(), "deleted 1 of 3") {
		t.Fatalf("a refused generation: %v", err)
	}
	if fmt.Sprint(f.deleted) != "[3]" {
		t.Fatalf("deleted %v: the newest must stay when one fails", f.deleted)
	}

	// nothing by that name
	f = &fakeGCS{objects: map[string][]int64{"db-old": {9}}}
	if err := deleteGenerations(ctx, fakeStorage(t, f), "bkt", "db"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing: %v, want ErrNotFound", err)
	}
}

func TestWrittenStorageReadsTheNewGeneration(t *testing.T) {
	f := &fakeGCS{objects: map[string][]int64{"db": {3, 9}}}
	sec := attrsSecret(context.Background(), fakeStorage(t, f), Secret{Backend: Storage, Parent: "bkt", Name: "db"})
	if sec.Generation != 9 || sec.Metageneration != 1 || sec.KMSKey == "" || sec.UpdatedAt.IsZero() {
		t.Fatalf("read back %+v, want generation 9 with its metadata", sec)
	}
	// unreadable: the secret as given, still reported as written by the caller
	sec = attrsSecret(context.Background(), fakeStorage(t, f), Secret{Backend: Storage, Parent: "bkt", Name: "gone"})
	if sec.Generation != 0 || sec.Name != "gone" {
		t.Fatalf("missing object: %+v", sec)
	}
	var werr error = &WrittenError{Err: errors.New("failed to update Storage IAM policy for db: 403")}
	if !errors.As(werr, new(*WrittenError)) || !strings.Contains(werr.Error(), "the value was saved") {
		t.Fatalf("WrittenError: %v", werr)
	}
}
