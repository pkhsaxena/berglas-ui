package main

// The env and exec subcommands load the keys of a .env secret into a
// program's environment. Both only read: nothing is written to Google Cloud,
// to disk or to the audit log, and no value is ever put in an error or log.

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/envfile"
	"berglas-ui/core/internal/gcpauth"
	"berglas-ui/core/internal/secrets"
)

// errUsage marks a mistake in the command line (exit 2, not 1).
var errUsage = errors.New("usage")

type cli struct {
	stdout, stderr io.Writer
	// stdoutTTY: stdout is a terminal, where env doesn't print values
	stdoutTTY bool
	getenv    func(string) string
	environ   []string
	lookPath  func(string) (string, error)
	// execve replaces this process with the program (execProgram)
	execve func(path string, argv, env []string) error
	// open loads the config and makes the store
	open func(configPath string, demo bool) (secrets.Store, config.Config, error)
}

func newCLI() *cli {
	fi, err := os.Stdout.Stat()
	return &cli{
		stdout:    os.Stdout,
		stderr:    os.Stderr,
		stdoutTTY: err == nil && fi.Mode()&os.ModeCharDevice != 0,
		getenv:    os.Getenv,
		environ:   os.Environ(),
		lookPath:  exec.LookPath,
		execve:    execProgram,
		open:      openStore,
	}
}

// openStore loads the config file (the same one the ui uses, for its sources,
// protect patterns and identity) and makes a store that reads Google Cloud,
// or the demo secrets.
func openStore(configPath string, demo bool) (secrets.Store, config.Config, error) {
	if demo && configPath == "" {
		cfg := config.Config{Sources: []config.Source{{Backend: "storage", Parent: "demo-bucket"}, {Backend: "sm", Parent: "demo-project"}}}
		return secrets.NewDemo(), cfg, nil
	}
	if configPath == "" {
		def, err := config.DefaultPath()
		if err != nil {
			return nil, config.Config{}, fmt.Errorf("find config dir: %w", err)
		}
		configPath = def
	}
	f, err := config.Load(configPath)
	if err != nil {
		return nil, config.Config{}, err
	}
	cfg := f.Get()
	if demo {
		return secrets.NewDemo(), cfg, nil
	}
	creds := cfg.Credentials
	return &secrets.Service{
		Auth:       gcpauth.Auth{Impersonate: creds.ImpersonateServiceAccount, QuotaProject: creds.QuotaProject},
		NoFastRead: os.Getenv("BERGLAS_UI_FAST_READ") == "0",
	}, cfg, nil
}

const envUsage = `usage: berglas-ui env [flags] <secret>

Prints the keys of a .env secret as shell commands that set them. Load them
into the current shell with:

  eval "$(berglas-ui env <secret>)"      # sh, bash, zsh
  berglas-ui env <secret> | source       # fish

<secret> is berglas://bucket/object[#generation], sm://project/name[#version],
or a bare name found in exactly one of the config's sources.

flags:
`

const execUsage = `usage: berglas-ui exec [flags] <secret> -- <program> [args...]

Runs program with the keys of a .env secret added to its environment. The
values never pass through a shell, the screen or a file.

<secret> is berglas://bucket/object[#generation], sm://project/name[#version],
or a bare name found in exactly one of the config's sources.

flags:
`

// options are the flags both subcommands take.
type options struct {
	config         string
	demo           bool
	only           string
	allowProtected bool
}

func (o *options) register(fs *flag.FlagSet, getenv func(string) string) {
	fs.StringVar(&o.config, "config", getenv("BERGLAS_UI_CONFIG"), "config file (default ~/.berglas-ui/config.yaml)")
	fs.BoolVar(&o.demo, "demo", false, "read the made-up demo secrets; nothing reaches google cloud")
	fs.StringVar(&o.only, "only", "", "comma-separated keys to load; the others are left out")
	fs.BoolVar(&o.allowProtected, "allow-protected", false, "load a secret whose name matches a protect pattern in the config")
}

// run runs `berglas-ui env|exec ...` (args[0] is the subcommand) and returns
// the exit code: 0, 1 for a failure, 2 for a bad command line.
func (c *cli) run(ctx context.Context, args []string) int {
	var err error
	switch args[0] {
	case "env":
		err = c.env(ctx, args[1:])
	case "exec":
		err = c.exec(ctx, args[1:])
	default:
		err = fmt.Errorf("%w: unknown command %q", errUsage, args[0])
	}
	switch {
	case err == nil:
		return 0
	case errors.Is(err, flag.ErrHelp):
		return 0
	case errors.Is(err, errUsage):
		if msg := strings.TrimPrefix(err.Error(), errUsage.Error()+": "); msg != errUsage.Error() {
			fmt.Fprintln(c.stderr, "error:", msg)
		}
		return 2
	default:
		fmt.Fprintln(c.stderr, "error:", err)
		return 1
	}
}

func (c *cli) flagSet(name, usage string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(c.stderr)
	fs.Usage = func() {
		fmt.Fprint(c.stderr, usage)
		fs.PrintDefaults()
	}
	return fs
}

// parse reads flags before and after the positional arguments, so
// `env app-env -keys` works as well as `env -keys app-env`.
func parse(fs *flag.FlagSet, args []string) ([]string, error) {
	var pos []string
	for {
		if err := fs.Parse(args); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return nil, err
			}
			return nil, fmt.Errorf("%w: %v", errUsage, err)
		}
		if fs.NArg() == 0 {
			return pos, nil
		}
		pos = append(pos, fs.Arg(0))
		args = fs.Args()[1:]
	}
}

func (c *cli) env(ctx context.Context, args []string) error {
	var o options
	fs := c.flagSet("env", envUsage)
	o.register(fs, c.getenv)
	shell := fs.String("shell", "", "sh, bash, zsh or fish (default: from $SHELL)")
	keysOnly := fs.Bool("keys", false, "print the key names only, no values")
	print := fs.Bool("print", false, "print values even when stdout is a terminal")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		fs.Usage()
		return errUsage
	}
	quote, set, err := c.shellSyntax(*shell)
	if err != nil {
		return err
	}
	name, kvs, err := c.load(ctx, o, pos[0])
	if err != nil {
		return err
	}
	if *keysOnly || (c.stdoutTTY && !*print) {
		var b strings.Builder
		for _, kv := range kvs {
			b.WriteString(kv.key + "\n")
		}
		_, err := io.WriteString(c.stdout, b.String())
		if !*keysOnly {
			load := fmt.Sprintf(`eval "$(berglas-ui env %s)"`, pos[0])
			if strings.HasPrefix(set("K", "v"), "set ") {
				load = fmt.Sprintf("berglas-ui env %s | source", pos[0])
			}
			fmt.Fprintf(c.stderr, "# values are not printed to a terminal. Load them with:\n#   %s\n# or pass -print\n", load)
		}
		return err
	}
	var b bytes.Buffer
	var skipped []string
	for _, kv := range kvs {
		if !envfile.IsShellName(kv.key) {
			if o.only != "" {
				return fmt.Errorf("%s: %s is not a shell variable name; berglas-ui exec can still pass it to a program", name, kv.key)
			}
			skipped = append(skipped, kv.key)
			continue
		}
		b.WriteString(set(kv.key, quote(kv.value)))
	}
	if len(skipped) > 0 {
		fmt.Fprintf(c.stderr, "# skipped %s: not shell variable names (berglas-ui exec passes them)\n", strings.Join(skipped, ", "))
	}
	// one write, after every check, so a failure never leaves half the keys set
	_, err = c.stdout.Write(b.Bytes())
	return err
}

func (c *cli) shellSyntax(name string) (quote func(string) string, set func(k, q string) string, err error) {
	posix := func(k, q string) string { return "export " + k + "=" + q + "\n" }
	fish := func(k, q string) string { return "set -gx " + k + " " + q + "\n" }
	given := name != ""
	if !given {
		name = filepath.Base(c.getenv("SHELL"))
	}
	switch name {
	case "sh", "bash", "zsh", "ksh", "dash", ".", "":
		return envfile.QuotePOSIX, posix, nil
	case "fish":
		return envfile.QuoteFish, fish, nil
	}
	if given {
		return nil, nil, fmt.Errorf("%w: -shell must be sh, bash, zsh or fish, not %q", errUsage, name)
	}
	return nil, nil, fmt.Errorf("$SHELL is %s, which env can't write for; pass -shell sh, bash, zsh or fish, or use berglas-ui exec", name)
}

func (c *cli) exec(ctx context.Context, args []string) error {
	var o options
	fs := c.flagSet("exec", execUsage)
	o.register(fs, c.getenv)
	dash := -1
	for i, a := range args {
		if a == "--" {
			dash = i
			break
		}
	}
	if dash < 0 {
		fs.Usage()
		return fmt.Errorf("%w: put -- before the program to run", errUsage)
	}
	pos, err := parse(fs, args[:dash])
	if err != nil {
		return err
	}
	argv := args[dash+1:]
	if len(pos) != 1 || len(argv) == 0 {
		fs.Usage()
		return errUsage
	}
	_, kvs, err := c.load(ctx, o, pos[0])
	if err != nil {
		return err
	}
	path, err := c.lookPath(argv[0])
	if err != nil {
		return fmt.Errorf("find %s: %w", argv[0], err)
	}
	env := append([]string(nil), c.environ...)
	at := map[string]int{}
	for i, e := range env {
		if k, _, ok := strings.Cut(e, "="); ok {
			at[k] = i
		}
	}
	for _, kv := range kvs {
		if i, ok := at[kv.key]; ok {
			env[i] = kv.key + "=" + kv.value
		} else {
			env = append(env, kv.key+"="+kv.value)
		}
	}
	if err := c.execve(path, argv, env); err != nil {
		return fmt.Errorf("run %s: %w", argv[0], err)
	}
	return nil
}

type keyValue struct{ key, value string }

// load reads the secret and returns its decoded keys, in file order, and the
// name it was read by. It fails, naming keys and lines but never values,
// when the secret is protected without -allow-protected, isn't a .env file,
// or a value can't be decoded or held in an environment variable.
func (c *cli) load(ctx context.Context, o options, arg string) (string, []keyValue, error) {
	store, cfg, err := c.open(o.config, o.demo)
	if err != nil {
		return "", nil, err
	}
	ref, err := locate(ctx, store, cfg, arg)
	if err != nil {
		return "", nil, err
	}
	name := refString(ref)
	if cfg.ProtectedFor(string(ref.Backend), ref.Parent, ref.Name) {
		if !o.allowProtected {
			return "", nil, fmt.Errorf("%s is protected (its name matches a protect pattern in the config); pass -allow-protected to load it", name)
		}
		fmt.Fprintf(c.stderr, "# loading protected secret %s\n", name)
	}
	sec, err := store.Read(ctx, ref)
	if err != nil {
		return "", nil, fmt.Errorf("read %s: %w", name, err)
	}
	text := string(sec.Plaintext)
	pairs, ok := envfile.Parse(text)
	if !utf8.ValidString(text) || !ok {
		return "", nil, fmt.Errorf("%s is not a .env file (at least 80%% of its lines must be KEY=value)", name)
	}
	var want map[string]bool
	if o.only != "" {
		want = map[string]bool{}
		for _, k := range strings.Split(o.only, ",") {
			if k = strings.TrimSpace(k); k != "" {
				want[k] = true
			}
		}
	}
	var out []keyValue
	for _, p := range pairs {
		if want != nil && !want[p.Key] {
			continue
		}
		delete(want, p.Key)
		v, err := envfile.Decode(p.Raw)
		if err != nil {
			return "", nil, fmt.Errorf("%s line %d: %s: %w", name, p.Line, p.Key, err)
		}
		if strings.ContainsRune(v, 0) {
			return "", nil, fmt.Errorf("%s line %d: %s: the value holds a NUL byte, which an environment variable can't", name, p.Line, p.Key)
		}
		out = append(out, keyValue{p.Key, v})
	}
	if len(want) > 0 {
		var missing []string
		for k := range want {
			missing = append(missing, k)
		}
		return "", nil, fmt.Errorf("%s has no key %s", name, strings.Join(missing, ", "))
	}
	return name, out, nil
}

// locate turns the command line's secret into a Ref: a berglas:// or sm://
// reference as is, or a bare name looked up in every configured source. A
// bare name must be found in exactly one, and every source must answer, so
// a source that can't be listed can't hide a second match.
func locate(ctx context.Context, store secrets.Store, cfg config.Config, arg string) (secrets.Ref, error) {
	if strings.Contains(arg, "://") {
		return secrets.ParseRef(arg)
	}
	if len(cfg.Sources) == 0 {
		return secrets.Ref{}, fmt.Errorf("no sources in the config to look %s up in; give a reference: berglas://bucket/%s or sm://project/%s", arg, arg, arg)
	}
	var found []secrets.Ref
	var failed []string
	for _, s := range cfg.Sources {
		list, err := store.List(ctx, secrets.Backend(s.Backend), s.Parent, arg)
		if err != nil {
			failed = append(failed, fmt.Sprintf("%s://%s: %v", scheme(secrets.Backend(s.Backend)), s.Parent, err))
			continue
		}
		for _, sec := range list {
			if sec.Name == arg {
				found = append(found, secrets.Ref{Backend: secrets.Backend(s.Backend), Parent: s.Parent, Name: arg})
			}
		}
	}
	if len(failed) > 0 {
		return secrets.Ref{}, fmt.Errorf("couldn't look %s up in every source (give a berglas:// or sm:// reference to skip the lookup):\n  %s", arg, strings.Join(failed, "\n  "))
	}
	switch len(found) {
	case 1:
		return found[0], nil
	case 0:
		var where []string
		for _, s := range cfg.Sources {
			where = append(where, s.Parent)
		}
		return secrets.Ref{}, fmt.Errorf("no secret named %s in %s", arg, strings.Join(where, ", "))
	}
	var names []string
	for _, r := range found {
		names = append(names, refString(r))
	}
	return secrets.Ref{}, fmt.Errorf("%s is in more than one source; give one of:\n  %s", arg, strings.Join(names, "\n  "))
}

func scheme(b secrets.Backend) string {
	if b == secrets.Storage {
		return "berglas"
	}
	return "sm"
}

func refString(r secrets.Ref) string {
	s := scheme(r.Backend) + "://" + r.Parent + "/" + r.Name
	if r.Version != "" && r.Version != "latest" {
		if _, err := strconv.ParseInt(r.Version, 10, 64); err == nil {
			s += "#" + r.Version
		}
	}
	return s
}
