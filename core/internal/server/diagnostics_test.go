package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/gcpauth"
	"berglas-ui/core/internal/secrets"
)

// Every piece of text in this config carries "leak"; none of it may reach the
// diagnostics, which end up pasted in public bug reports.
const leakyConfig = `readOnly: true
protect: ["leak-global-*", "leak-other-*"]
lockAfterMinutes: 15
credentials:
  impersonateServiceAccount: leak-sa@leak-project.iam.gserviceaccount.com
  quotaProject: leak-quota-project
sources:
  - backend: storage
    parent: leak-bucket
    label: leak-label
    kmsKey: projects/leak-p/locations/global/keyRings/leak-ring/cryptoKeys/leak-key
    group: "{leak}-{env}"
    protect: ["leak-source-*"]
  - backend: sm
    parent: projects/leak-sm-project
    readOnly: true
watch:
  - {backend: storage, parent: leak-bucket, name: leak-secret}
`

func TestDiagnosticsCarryNoNames(t *testing.T) {
	t.Setenv("GOOGLE_APPLICATION_CREDENTIALS", "/Users/leak-user/leak-adc.json")
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(leakyConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	s := New("", secrets.NewDemo(), cfg, nil, "test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.Demo = true
	// main sets the identity in effect from the config's credentials
	s.Auth = gcpauth.Auth{Impersonate: cfg.Get().Credentials.ImpersonateServiceAccount, QuotaProject: cfg.Get().Credentials.QuotaProject}
	rec := desk(s.DesktopHandler(&fakeDesktop{}), http.MethodGet, "/api/diagnostics", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/diagnostics: %d %s", rec.Code, rec.Body)
	}
	body := rec.Body.String()
	if strings.Contains(strings.ToLower(body), "leak") {
		t.Fatalf("diagnostics carry text from the config: %s", body)
	}

	var d diagnostics
	if err := json.Unmarshal(rec.Body.Bytes(), &d); err != nil {
		t.Fatal(err)
	}
	if d.Sources["storage"] != 1 || d.Sources["sm"] != 1 || len(d.Sources) != 2 {
		t.Errorf("sources = %v, want one storage and one sm", d.Sources)
	}
	if d.ReadOnlySources != 1 || !d.ReadOnly || d.ProtectPatterns != 3 || d.LockAfterMinutes != 15 || d.Watched != 1 {
		t.Errorf("counts wrong: %+v", d)
	}
	if !d.Impersonation || !d.QuotaProject || !d.CredentialsFile || !d.Demo || d.Passkeys {
		t.Errorf("flags wrong: %+v", d)
	}
	if d.Version != "test" || d.OS == "" || d.Arch == "" || !strings.HasPrefix(d.Go, "go") {
		t.Errorf("build facts wrong: %+v", d)
	}
}
