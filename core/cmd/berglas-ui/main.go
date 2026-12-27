// Command berglas-ui runs the core: a localhost JSON API over the berglas
// library that also serves the embedded UI.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/gcpauth"
	"berglas-ui/core/internal/secrets"
	"berglas-ui/core/internal/server"
	"berglas-ui/core/webui"
)

var version = "dev"

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "env" || os.Args[1] == "exec") {
		os.Exit(newCLI().run(context.Background(), os.Args[1:]))
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run() error {
	defaultConfig, err := config.DefaultPath()
	if err != nil {
		return fmt.Errorf("find config dir: %w", err)
	}
	configPath := flag.String("config", envOr("BERGLAS_UI_CONFIG", defaultConfig), "config file (created on first save)")
	listen := flag.String("listen", os.Getenv("BERGLAS_UI_LISTEN"), "address to listen on; overrides the config file (default 127.0.0.1:0, a free port)")
	allowNonLoopback := flag.Bool("allow-non-loopback", os.Getenv("BERGLAS_UI_ALLOW_NON_LOOPBACK") == "1",
		"allow listening on a non-loopback address (only for containers with a 127.0.0.1-bound port mapping)")
	open := flag.Bool("open", false, "open the ui in the default browser (also: openBrowser in the config)")
	apiOnly := flag.Bool("api-only", false, "serve the api without the embedded ui")
	demo := flag.Bool("demo", false, "serve made-up secrets from memory; nothing reaches google cloud")
	passkeys := flag.Bool("passkeys", os.Getenv("BERGLAS_UI_PASSKEYS") != "0",
		"sign in with a passkey at http://"+server.PasskeyHost+" (false: a new token link each launch; also off for -demo without -config)")
	flag.Usage = func() {
		fmt.Fprintf(flag.CommandLine.Output(), "usage: berglas-ui [flags]          serve the ui\n"+
			"       berglas-ui env <secret>     print a .env secret's keys for eval (see berglas-ui env -h)\n"+
			"       berglas-ui exec <secret> -- <program> [args...]\n\nflags:\n")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() > 0 {
		flag.Usage()
		return fmt.Errorf("unknown command %q", flag.Arg(0))
	}

	log := slog.New(slog.NewTextHandler(os.Stderr, nil))

	throwaway := false
	if *demo {
		configSet := os.Getenv("BERGLAS_UI_CONFIG") != ""
		flag.Visit(func(f *flag.Flag) { configSet = configSet || f.Name == "config" })
		if !configSet {
			// Keep demo sources out of the real config file.
			if *configPath, err = demoConfig(); err != nil {
				return err
			}
			throwaway = true
		}
	}

	cfg, err := config.Load(*configPath)
	if err != nil {
		return err
	}
	svc := newService(cfg.Get().Credentials, os.Getenv)
	auth := svc.Auth
	var store secrets.Store = svc
	if *demo {
		store = secrets.NewDemo()
	}
	*open = *open || cfg.Get().OpenBrowser
	if *listen == "" {
		*listen = cfg.Get().Listen
	}
	if *listen == "" {
		*listen = "127.0.0.1:0"
	}

	host, _, err := net.SplitHostPort(*listen)
	if err != nil {
		return fmt.Errorf("bad -listen %q: %w", *listen, err)
	}
	if ip := net.ParseIP(host); (ip == nil || !ip.IsLoopback()) && host != "localhost" {
		if !*allowNonLoopback {
			return fmt.Errorf("refusing to listen on %s: not a loopback address (pass -allow-non-loopback inside a container)", *listen)
		}
		log.Warn("listening on a non-loopback address; publish the port as 127.0.0.1:<port> only", "listen", *listen)
	}

	token := os.Getenv("BERGLAS_UI_TOKEN")
	if token == "" {
		b := make([]byte, 32)
		if _, err := rand.Read(b); err != nil {
			return fmt.Errorf("generate token: %w", err)
		}
		token = hex.EncodeToString(b)
	}

	ui := webui.FS()
	if *apiOnly {
		ui = nil
	} else if ui == nil {
		log.Warn("ui not built; serving the api only")
	}

	api := server.New(token, store, cfg, ui, version, log)
	api.Demo = *demo
	api.Auth = auth
	api.ThrowawayConfig = throwaway
	// a throwaway demo config would mean a new passkey in your keychain each run
	if *passkeys && !throwaway {
		if api.Passkeys, err = server.LoadPasskeys(filepath.Join(filepath.Dir(cfg.Path()), "passkeys.json")); err != nil {
			return err
		}
	}
	srv := &http.Server{
		Addr:              *listen,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		return err
	}
	port := strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)

	// In a container the listen host is 0.0.0.0; the browser still uses localhost.
	linkHost := host
	if ip := net.ParseIP(host); ip != nil && ip.IsUnspecified() {
		linkHost = "127.0.0.1"
	}
	if api.Passkeys != nil {
		linkHost = server.PasskeyHost
	}
	base := "http://" + net.JoinHostPort(linkHost, port)
	link := base + "/auth?token=" + token
	if *demo {
		fmt.Fprintln(os.Stderr, "# demo mode: made-up secrets in memory, nothing reaches google cloud, changes vanish on exit")
	}
	fmt.Fprintf(os.Stderr, "berglas-ui %s\n# config: %s\n", version, cfg.Path())
	switch {
	case api.Passkeys == nil:
		fmt.Fprintf(os.Stderr, "# open this link; it carries this session's access token:\n%s\n", link)
	case api.Passkeys.Count() == 0:
		fmt.Fprintf(os.Stderr, "# no passkey registered yet. Open this link once to register one; it stops working after that:\n%s\n", link)
	default:
		n := api.Passkeys.Count()
		fmt.Fprintf(os.Stderr, "# open %s and sign in with your passkey (%d registered in %s)\n# lost them all? delete that file and restart for a new setup link\n", base, n, api.Passkeys.Path())
		link = base
	}
	if *open {
		openBrowser(link, log)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	// watched secrets are checked here too; the browser ui shows what changed
	api.StartWatcher(ctx, nil)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// demoConfig writes a fresh config listing the demo sources to a temp dir.
func demoConfig() (string, error) {
	dir, err := os.MkdirTemp("", "berglas-ui-demo-")
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, "config.yaml")
	// the same demo sources as the mac app: the bucket grouped by service and
	// environment, so the matrix, drift and environment colors show
	body := "# demo config; deleted with your temp dir\nsources:\n  - backend: storage\n    parent: demo-bucket\n    group: \"{service}-{env}-env\"\n  - backend: sm\n    parent: demo-project\n"
	return path, os.WriteFile(path, []byte(body), 0o600)
}

// newService reads Google Cloud as the config's identity.
// BERGLAS_UI_FAST_READ=0 makes every read go through the berglas library.
func newService(creds config.Credentials, getenv func(string) string) *secrets.Service {
	return &secrets.Service{
		Auth:       gcpauth.Auth{Impersonate: creds.ImpersonateServiceAccount, QuotaProject: creds.QuotaProject},
		NoFastRead: getenv("BERGLAS_UI_FAST_READ") == "0",
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func openBrowser(url string, log *slog.Logger) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		log.Warn("could not open browser", "err", err)
	}
}
