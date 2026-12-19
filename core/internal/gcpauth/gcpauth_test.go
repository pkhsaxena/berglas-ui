package gcpauth

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

// The clients the core keeps are built inside a request, whose context ends
// moments later. Their tokens must still refresh afterwards: with the
// request's context kept, every call failed with "context canceled" once the
// first token ran out, about an hour in.
func TestImpersonatedTokensRefreshAfterTheRequestEnds(t *testing.T) {
	// nothing may leave the machine: every outside call goes to this proxy,
	// which notes the host and refuses (localhost is never proxied)
	var mu sync.Mutex
	var proxied []string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		proxied = append(proxied, r.Host)
		mu.Unlock()
		http.Error(w, "refused by the test", http.StatusForbidden)
	}))
	defer proxy.Close()
	t.Setenv("HTTPS_PROXY", proxy.URL)
	t.Setenv("HTTP_PROXY", proxy.URL)

	// the ADC file's token server. Older Google libraries send the base token
	// request here; newer ones send it to Google's default, which the proxy sees.
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"access_token":"base","token_type":"Bearer","expires_in":3600}`)
	}))
	defer srv.Close()
	creds := filepath.Join(t.TempDir(), "adc.json")
	adc := fmt.Sprintf(`{"type":"authorized_user","client_id":"id","client_secret":"secret","refresh_token":"refresh","token_uri":%q}`, srv.URL)
	if err := os.WriteFile(creds, []byte(adc), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GOOGLE_APPLICATION_CREDENTIALS", creds)

	ctx, cancel := context.WithCancel(context.Background())
	ts, _, err := Auth{Impersonate: "sa@example-project.iam.gserviceaccount.com"}.TokenSource(ctx)
	if err != nil {
		t.Fatal(err)
	}
	cancel() // the request that built it is over

	_, err = ts.Token() // fails at the refusing proxy; what matters is how far it got
	if err != nil && strings.Contains(err.Error(), "context canceled") {
		t.Fatalf("the token source kept the request's context: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	baseToken := asked.Load() > 0
	for _, h := range proxied {
		baseToken = baseToken || strings.HasPrefix(h, "oauth2.googleapis.com")
	}
	if !baseToken {
		t.Fatalf("the base token was never asked for (proxied: %v, err: %v)", proxied, err)
	}
}
