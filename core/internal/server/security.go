package server

import (
	"crypto/subtle"
	"net"
	"net/http"
	"strings"
	"time"
)

// The core serves secrets over plain HTTP on a local port, so any web page the
// user has open could try to reach it. These checks stop that:
//
//   - loopbackHost rejects requests whose Host is not localhost, which defeats
//     DNS rebinding (evil.example resolving to 127.0.0.1).
//   - requireToken rejects API calls without the per-launch token, sent as an
//     HttpOnly SameSite=Strict cookie (browser) or a Bearer header (other
//     clients). With passkeys on (passkeys.go) it wants a passkey session's
//     cookie instead, and neither the token nor a Bearer header opens the API.
//   - sameOrigin rejects cross-site browser requests via Origin and
//     Sec-Fetch-Site, as a second line behind the SameSite cookie.

func isLoopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") || strings.EqualFold(host, PasskeyHost) {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func loopbackHost(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			// The refusal is answered here, outside securityHeaders, so it
			// sets the headers itself: every response carries them.
			setSecurityHeaders(w.Header())
			http.Error(w, "error: host not allowed — open the ui via localhost", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// setSecurityHeaders sets the headers every response carries. security_test
// security_headers_test.go checks each value, so changing one is a deliberate edit there too.
func setSecurityHeaders(header http.Header) {
	header.Set("Cache-Control", "no-store")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-Frame-Options", "DENY")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("Content-Security-Policy",
		"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setSecurityHeaders(w.Header())
		next.ServeHTTP(w, r)
	})
}

func sameOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Sec-Fetch-Site") {
		case "", "same-origin", "none":
		default:
			writeError(w, http.StatusForbidden, "cross_site", "cross-site request blocked")
			return
		}
		if o := r.Header.Get("Origin"); o != "" && o != "http://"+r.Host {
			writeError(w, http.StatusForbidden, "cross_site", "cross-origin request blocked")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) cookieName(r *http.Request) string {
	// Cookies ignore ports, so two instances on different ports would
	// overwrite each other's cookie without the port in the name.
	_, port, _ := net.SplitHostPort(r.Host)
	return "berglas_ui_" + port
}

func (s *Server) tokenOK(got string) bool {
	return got != "" && subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) == 1
}

// requestToken is the token a legacy-mode request carries, in a Bearer
// header or the cookie.
func (s *Server) requestToken(r *http.Request) string {
	if a := r.Header.Get("Authorization"); strings.HasPrefix(a, "Bearer ") {
		return strings.TrimPrefix(a, "Bearer ")
	}
	if c, err := r.Cookie(s.cookieName(r)); err == nil {
		return c.Value
	}
	return ""
}

func (s *Server) requireToken(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.Passkeys != nil {
			if _, sess, ok := s.sessionFrom(r); !ok || sess.setup {
				writeError(w, http.StatusUnauthorized, "unauthorized", "sign in with your passkey")
				return
			}
		} else if !s.tokenOK(s.requestToken(r)) {
			writeError(w, http.StatusUnauthorized, "unauthorized", "open the link printed in the terminal that started berglas-ui")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// handleAuth exchanges the token from the printed launch link for a cookie, so
// the token leaves the address bar and browser history after one redirect.
// With passkeys on, the link is the setup link: it works only while no
// passkey is registered, and its cookie may only register the first one.
func (s *Server) handleAuth(w http.ResponseWriter, r *http.Request) {
	if !s.tokenOK(r.URL.Query().Get("token")) {
		http.Error(w, "error: invalid token — use the link printed in the terminal", http.StatusUnauthorized)
		return
	}
	if s.Passkeys != nil {
		if s.Passkeys.Count() > 0 {
			http.Error(w, "error: a passkey is already registered, so this setup link no longer works — open / and sign in with your passkey", http.StatusForbidden)
			return
		}
		id := s.signIn.newSession(session{expires: time.Now().Add(setupTTL), setup: true})
		s.setSessionCookie(w, r, id, setupTTL)
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     s.cookieName(r),
		Value:    s.token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	})
	http.Redirect(w, r, "/", http.StatusSeeOther)
}
