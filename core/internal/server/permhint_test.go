package server

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"berglas-ui/core/internal/secrets"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestPermissionHint(t *testing.T) {
	cases := []struct {
		name, msg string
		want      []string // parts the hint must hold; none means no hint
	}{
		{
			name: "kms decrypt over grpc, with the key named",
			msg:  "failed to read secret: failed to decrypt dek: rpc error: code = PermissionDenied desc = Permission 'cloudkms.cryptoKeyVersions.useToDecrypt' denied on resource 'projects/p/locations/global/keyRings/r/cryptoKeys/k' (or it may not exist).",
			want: []string{"Cloud KMS CryptoKey Decrypter", "roles/cloudkms.cryptoKeyDecrypter", "on projects/p/locations/global/keyRings/r/cryptoKeys/k", "for cloudkms.cryptoKeyVersions.useToDecrypt"},
		},
		{
			name: "storage read over json, no resource named",
			msg:  "googleapi: Error 403: me@example.com does not have storage.objects.get access to the Google Cloud Storage object. Permission 'storage.objects.get' denied on resource (or it may not exist)., forbidden",
			want: []string{"Storage Object Viewer", "roles/storage.objectViewer", "on the bucket", "for storage.objects.get"},
		},
		{
			name: "storage, only the does-not-have form",
			msg:  "googleapi: Error 403: me@example.com does not have storage.objects.delete access to the Google Cloud Storage object., forbidden",
			want: []string{"roles/storage.objectUser", "on the bucket", "for storage.objects.delete"},
		},
		{
			name: "secret manager access, for resource",
			msg:  "rpc error: code = PermissionDenied desc = Permission 'secretmanager.versions.access' denied for resource 'projects/p/secrets/s/versions/latest' (or it may not exist).",
			want: []string{"Secret Manager Secret Accessor", "roles/secretmanager.secretAccessor", "on projects/p/secrets/s/versions/latest"},
		},
		{
			name: "secret manager create names the project",
			msg:  "rpc error: code = PermissionDenied desc = Permission 'secretmanager.secrets.create' denied",
			want: []string{"roles/secretmanager.editor", "on the project"},
		},
		{
			name: "a permission not in the table",
			msg:  "rpc error: code = PermissionDenied desc = Permission 'compute.instances.list' denied on resource 'projects/p'",
		},
		{
			name: "a denial that names no permission",
			msg:  "rpc error: code = PermissionDenied desc = The caller does not have permission",
		},
	}
	for _, c := range cases {
		got := permissionHint(c.msg)
		if len(c.want) == 0 {
			if got != "" {
				t.Errorf("%s: got %q, want no hint", c.name, got)
			}
			continue
		}
		for _, w := range c.want {
			if !strings.Contains(got, w) {
				t.Errorf("%s: %q lacks %q", c.name, got, w)
			}
		}
	}
}

// every role in the table is one Google documents, written the same way
func TestRoleForIsWellFormed(t *testing.T) {
	for perm, r := range roleFor {
		svc := strings.SplitN(perm, ".", 2)[0]
		if !strings.HasPrefix(r.role, "roles/"+svc+".") || r.title == "" || !strings.HasPrefix(r.on, "the ") {
			t.Errorf("%s: %+v", perm, r)
		}
	}
}

// a refused permission's error response carries the role to ask for; other errors carry none
func TestFailSendsThePermissionHint(t *testing.T) {
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	send := func(err error) apiError {
		t.Helper()
		rec := httptest.NewRecorder()
		s.fail(rec, httptest.NewRequest(http.MethodGet, "/api/secrets/value", nil), err)
		var body map[string]apiError
		if jerr := json.Unmarshal(rec.Body.Bytes(), &body); jerr != nil {
			t.Fatal(jerr)
		}
		return body["error"]
	}
	denied := status.Error(codes.PermissionDenied, "Permission 'cloudkms.cryptoKeyVersions.useToDecrypt' denied on resource 'projects/p/locations/global/keyRings/r/cryptoKeys/k' (or it may not exist).")
	e := send(fmt.Errorf("failed to decrypt dek: %w", denied))
	if e.Code != "permission_denied" || !strings.Contains(e.Hint, "roles/cloudkms.cryptoKeyDecrypter") {
		t.Errorf("denied: %+v", e)
	}
	if e := send(secrets.ErrNotFound); e.Hint != "" {
		t.Errorf("not found carries a hint: %+v", e)
	}
}
