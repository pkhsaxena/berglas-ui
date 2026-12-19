package server

import (
	"net/http"
	"os"
	"runtime"

	"berglas-ui/core/internal/secrets"
)

// diagnostics is what "Copy diagnostics" puts in a bug report. It holds only
// fixed words, counts and yes/no answers, never text from the config or from
// Google: no bucket, project, secret or account names, no patterns, no paths.
// A test (diagnostics_test.go) holds it to that.
type diagnostics struct {
	Version string `json:"version"`
	OS      string `json:"os"`
	Arch    string `json:"arch"`
	Go      string `json:"go"`
	Demo    bool   `json:"demo"`
	// Sources counts sources by backend: "storage", "sm", or "other".
	Sources         map[string]int `json:"sources"`
	ReadOnlySources int            `json:"readOnlySources"`
	ReadOnly        bool           `json:"readOnly"`
	// ProtectPatterns counts the global and per-source patterns, not what they say.
	ProtectPatterns int  `json:"protectPatterns"`
	Impersonation   bool `json:"impersonation"`
	QuotaProject    bool `json:"quotaProject"`
	// CredentialsFile says GOOGLE_APPLICATION_CREDENTIALS is set, not where it points.
	CredentialsFile  bool `json:"credentialsFile"`
	Passkeys         bool `json:"passkeys"`
	LockAfterMinutes int  `json:"lockAfterMinutes"`
	Watched          int  `json:"watched"`
}

func (s *Server) handleDiagnostics(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.diagnostics())
}

func (s *Server) diagnostics() diagnostics {
	c := s.cfg.Get()
	auth := s.auth()
	d := diagnostics{
		Version:          s.version,
		OS:               runtime.GOOS,
		Arch:             runtime.GOARCH,
		Go:               runtime.Version(),
		Demo:             s.Demo,
		Sources:          map[string]int{},
		ReadOnly:         c.ReadOnly,
		ProtectPatterns:  len(c.Protect),
		Impersonation:    auth.Impersonate != "",
		QuotaProject:     auth.QuotaProject != "",
		CredentialsFile:  os.Getenv("GOOGLE_APPLICATION_CREDENTIALS") != "",
		Passkeys:         s.Passkeys != nil,
		LockAfterMinutes: c.LockAfterMinutes,
		Watched:          len(c.Watch),
	}
	for _, src := range c.Sources {
		// config.Load refuses other backends; they are still never named, so
		// no text from the config file can get through here
		switch b := secrets.Backend(src.Backend); b {
		case secrets.Storage, secrets.SecretManager:
			d.Sources[string(b)]++
		default:
			d.Sources["other"]++
		}
		if src.ReadOnly {
			d.ReadOnlySources++
		}
		d.ProtectPatterns += len(src.Protect)
	}
	return d
}
