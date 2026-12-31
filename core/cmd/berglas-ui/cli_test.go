package main

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"slices"
	"strings"
	"testing"

	"berglas-ui/core/internal/config"
	"berglas-ui/core/internal/secrets"
)

// every made-up value the tests store; none may show up where values must not
var testValues = []string{"pw-one", "it's", "line1", "line2", "dotted-v", "prod-pw", "worker-v", "zerobyte"}

const appEnv = "# app, dev\nDB_PASS=pw-one\nQUOTED=\"it's\"\nexport MULTI=\"line1\nline2\"\nlog.level=dotted-v\nEMPTY=\nTRAILING=keep # a comment\n"

type fakeRun struct {
	path string
	argv []string
	env  []string
}

type harness struct {
	c            *cli
	out, errb    bytes.Buffer
	store        *secrets.Memory
	cfg          config.Config
	ran          *fakeRun
	listErr      error
	openedConfig string
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	h := &harness{store: secrets.NewMemory()}
	ctx := context.Background()
	put := func(b secrets.Backend, parent, name, value string) {
		if _, err := h.store.Create(ctx, secrets.CreateInput{Backend: b, Parent: parent, Name: name, Plaintext: []byte(value), KMSKey: secrets.DemoKMSKey}); err != nil {
			t.Fatal(err)
		}
	}
	put(secrets.Storage, "demo-bucket", "app-dev-env", appEnv)
	put(secrets.Storage, "demo-bucket", "app-prod-env", "DB_PASS=prod-pw\n")
	put(secrets.Storage, "demo-bucket", "shared-env", "A=1\n")
	put(secrets.Storage, "demo-bucket", "plain-token", "just a token value\nnot env\n")
	put(secrets.Storage, "demo-bucket", "bad-quote-env", "OK=1\nBROKEN=\"pw-one\" trailing\n")
	put(secrets.Storage, "demo-bucket", "nul-env", "A=zerobyte\x00x\n")
	put(secrets.SecretManager, "demo-project", "worker-env", "QUEUE=worker-v\n")
	put(secrets.SecretManager, "demo-project", "shared-env", "A=2\n")
	h.cfg = config.Config{
		Protect: []string{"*-prod-*"},
		Sources: []config.Source{
			{Backend: "storage", Parent: "demo-bucket"},
			{Backend: "sm", Parent: "demo-project"},
		},
	}
	h.c = &cli{
		stdout:   &h.out,
		stderr:   &h.errb,
		getenv:   func(k string) string { return map[string]string{"SHELL": "/bin/zsh"}[k] },
		environ:  []string{"PATH=/usr/bin", "DB_PASS=old", "HOME=/home/demo"},
		lookPath: func(f string) (string, error) { return "/usr/bin/" + f, nil },
		execve: func(path string, argv, env []string) error {
			h.ran = &fakeRun{path, argv, env}
			return nil
		},
		open: func(configPath string, demo bool) (secrets.Store, config.Config, error) {
			h.openedConfig = configPath
			if h.listErr != nil {
				return failingList{h.store, h.listErr}, h.cfg, nil
			}
			return h.store, h.cfg, nil
		},
	}
	return h
}

// failingList is a store whose listing of demo-project fails.
type failingList struct {
	*secrets.Memory
	err error
}

func (f failingList) List(ctx context.Context, b secrets.Backend, parent, prefix string) ([]secrets.Secret, error) {
	if parent == "demo-project" {
		return nil, f.err
	}
	return f.Memory.List(ctx, b, parent, prefix)
}

func (h *harness) run(args ...string) int {
	h.out.Reset()
	h.errb.Reset()
	return h.c.run(context.Background(), args)
}

// noValues fails if a stored value appears in s.
func noValues(t *testing.T, where, s string, except ...string) {
	t.Helper()
	for _, v := range testValues {
		if !slices.Contains(except, v) && strings.Contains(s, v) {
			t.Errorf("%s holds the value %q:\n%s", where, v, s)
		}
	}
}

func TestEnvPrintsPOSIXExports(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "berglas://demo-bucket/app-dev-env"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	want := "export DB_PASS='pw-one'\n" +
		"export QUOTED='it'\\''s'\n" +
		"export MULTI='line1\nline2'\n" +
		"export EMPTY=''\n" +
		"export TRAILING='keep'\n"
	if h.out.String() != want {
		t.Fatalf("stdout:\n%s\nwant:\n%s", h.out.String(), want)
	}
	if !strings.Contains(h.errb.String(), "log.level") {
		t.Errorf("stderr should name the skipped key: %s", h.errb.String())
	}
	noValues(t, "stderr", h.errb.String())
}

func TestEnvOutputLoadsInRealShells(t *testing.T) {
	for _, sh := range []string{"bash", "zsh", "sh"} {
		t.Run(sh, func(t *testing.T) {
			path, err := exec.LookPath(sh)
			if err != nil {
				t.Skipf("%s is not installed", sh)
			}
			h := newHarness(t)
			if code := h.run("env", "-shell", sh, "app-dev-env"); code != 0 {
				t.Fatalf("exit %d: %s", code, h.errb.String())
			}
			script := h.out.String() + `printf '%s|%s|%s|%s' "$DB_PASS" "$QUOTED" "$MULTI" "$TRAILING"`
			out, err := exec.Command(path, "-c", script).Output()
			if err != nil {
				t.Fatal(err)
			}
			if want := "pw-one|it's|line1\nline2|keep"; string(out) != want {
				t.Fatalf("got %q want %q", out, want)
			}
		})
	}
}

func TestEnvFish(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "-shell", "fish", "app-dev-env", "-only", "QUOTED,DB_PASS"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	if want := "set -gx DB_PASS 'pw-one'\nset -gx QUOTED 'it\\'s'\n"; h.out.String() != want {
		t.Fatalf("got %q want %q", h.out.String(), want)
	}
}

func TestEnvShellFromSHELL(t *testing.T) {
	for shell, want := range map[string]string{"/opt/homebrew/bin/fish": "set -gx A '1'\n", "/bin/bash": "export A='1'\n", "": "export A='1'\n"} {
		h := newHarness(t)
		h.c.getenv = func(k string) string { return map[string]string{"SHELL": shell}[k] }
		if code := h.run("env", "berglas://demo-bucket/shared-env"); code != 0 || h.out.String() != want {
			t.Errorf("SHELL=%q: exit %d, %q", shell, code, h.out.String())
		}
	}
	h := newHarness(t)
	h.c.getenv = func(k string) string { return map[string]string{"SHELL": "/usr/bin/nu"}[k] }
	if code := h.run("env", "berglas://demo-bucket/shared-env"); code == 0 || !strings.Contains(h.errb.String(), "-shell") {
		t.Errorf("unknown shell: exit %d, %s", code, h.errb.String())
	}
	if code := h.run("env", "-shell", "pwsh", "berglas://demo-bucket/shared-env"); code != 2 {
		t.Errorf("-shell pwsh: exit %d", code)
	}
}

func TestEnvKeysListsNamesOnly(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "-keys", "app-dev-env"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	if want := "DB_PASS\nQUOTED\nMULTI\nlog.level\nEMPTY\nTRAILING\n"; h.out.String() != want {
		t.Fatalf("got %q", h.out.String())
	}
	noValues(t, "stdout", h.out.String())
	noValues(t, "stderr", h.errb.String())
}

func TestEnvToATerminalPrintsKeysNotValues(t *testing.T) {
	h := newHarness(t)
	h.c.stdoutTTY = true
	if code := h.run("env", "app-dev-env"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	noValues(t, "stdout", h.out.String())
	noValues(t, "stderr", h.errb.String())
	if !strings.Contains(h.out.String(), "DB_PASS") || !strings.Contains(h.errb.String(), `eval "$(berglas-ui env app-dev-env)"`) {
		t.Fatalf("stdout %q stderr %q", h.out.String(), h.errb.String())
	}
	if code := h.run("env", "-print", "app-dev-env"); code != 0 || !strings.Contains(h.out.String(), "pw-one") {
		t.Fatalf("-print: exit %d %q", code, h.out.String())
	}
}

func TestEnvOnly(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "-only", "EMPTY", "app-dev-env"); code != 0 || h.out.String() != "export EMPTY=''\n" {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	if code := h.run("env", "-only", "NOPE", "app-dev-env"); code != 1 || h.out.Len() != 0 || !strings.Contains(h.errb.String(), "NOPE") {
		t.Fatalf("missing key: exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	// asking for a key a shell can't hold is an error, not a quiet skip
	if code := h.run("env", "-only", "log.level", "app-dev-env"); code != 1 || h.out.Len() != 0 || !strings.Contains(h.errb.String(), "exec") {
		t.Fatalf("dotted key: exit %d %q %s", code, h.out.String(), h.errb.String())
	}
}

func TestBareNames(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "worker-env"); code != 0 || h.out.String() != "export QUEUE='worker-v'\n" {
		t.Fatalf("worker-env: exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	if code := h.run("env", "missing-env"); code != 1 || !strings.Contains(h.errb.String(), "demo-bucket") {
		t.Fatalf("missing: exit %d %s", code, h.errb.String())
	}
	if code := h.run("env", "shared-env"); code != 1 || !strings.Contains(h.errb.String(), "berglas://demo-bucket/shared-env") || !strings.Contains(h.errb.String(), "sm://demo-project/shared-env") {
		t.Fatalf("ambiguous: exit %d %s", code, h.errb.String())
	}
	h.cfg.Sources = nil
	if code := h.run("env", "worker-env"); code != 1 || !strings.Contains(h.errb.String(), "sm://") {
		t.Fatalf("no sources: exit %d %s", code, h.errb.String())
	}
}

func TestBareNameWithAFailingSourceFails(t *testing.T) {
	h := newHarness(t)
	h.listErr = errors.New("permission denied")
	// found in demo-bucket, but demo-project couldn't be checked: it may hold one too
	if code := h.run("env", "app-dev-env"); code != 1 || !strings.Contains(h.errb.String(), "permission denied") || h.out.Len() != 0 {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
}

func TestReferences(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "sm://demo-project/worker-env#1"); code != 0 || h.out.String() != "export QUEUE='worker-v'\n" {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	if code := h.run("env", "sm://demo-project/worker-env?destination=tempfile"); code != 1 {
		t.Fatalf("destination: exit %d", code)
	}
	if code := h.run("env", "sm://demo-project/worker-env#9"); code != 1 {
		t.Fatalf("no version 9: exit %d", code)
	}
}

func TestProtectedNeedsAFlag(t *testing.T) {
	h := newHarness(t)
	for _, args := range [][]string{{"env", "app-prod-env"}, {"exec", "app-prod-env", "--", "true"}} {
		if code := h.run(args...); code != 1 || !strings.Contains(h.errb.String(), "-allow-protected") || h.out.Len() != 0 || h.ran != nil {
			t.Fatalf("%v: exit %d %q %s", args, code, h.out.String(), h.errb.String())
		}
	}
	if code := h.run("env", "-allow-protected", "app-prod-env"); code != 0 || h.out.String() != "export DB_PASS='prod-pw'\n" || !strings.Contains(h.errb.String(), "protected") {
		t.Fatalf("allowed: exit %d %q %s", code, h.out.String(), h.errb.String())
	}
}

func TestNotAnEnvFile(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "plain-token"); code != 1 || !strings.Contains(h.errb.String(), ".env") {
		t.Fatalf("exit %d %s", code, h.errb.String())
	}
	noValues(t, "stderr", h.errb.String())
	if strings.Contains(h.errb.String(), "token value") {
		t.Fatalf("stderr holds the value: %s", h.errb.String())
	}
}

func TestBadValuesFailWithoutShowingThem(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "bad-quote-env"); code != 1 || h.out.Len() != 0 || !strings.Contains(h.errb.String(), "BROKEN") || !strings.Contains(h.errb.String(), "line 2") {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	noValues(t, "stderr", h.errb.String())
	if code := h.run("env", "nul-env"); code != 1 || h.out.Len() != 0 || !strings.Contains(h.errb.String(), "NUL") {
		t.Fatalf("nul: exit %d %q %s", code, h.out.String(), h.errb.String())
	}
	noValues(t, "stderr", h.errb.String())
}

func TestUsageErrors(t *testing.T) {
	h := newHarness(t)
	for _, args := range [][]string{
		{"env"},
		{"env", "a-env", "b-env"},
		{"env", "-nope", "a-env"},
		{"exec", "app-dev-env"},
		{"exec", "app-dev-env", "--"},
		{"exec", "--", "true"},
	} {
		if code := h.run(args...); code != 2 {
			t.Errorf("%v: exit %d, want 2", args, code)
		}
	}
	if h.ran != nil {
		t.Fatal("ran a program on a usage error")
	}
}

func TestConfigFlag(t *testing.T) {
	h := newHarness(t)
	if code := h.run("env", "-config", "/tmp/demo-config.yaml", "worker-env"); code != 0 || h.openedConfig != "/tmp/demo-config.yaml" {
		t.Fatalf("exit %d, opened %q", code, h.openedConfig)
	}
}

func TestExecRunsTheProgramWithTheKeys(t *testing.T) {
	h := newHarness(t)
	if code := h.run("exec", "app-dev-env", "--", "printenv", "-0", "--", "x"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	if h.ran == nil || h.ran.path != "/usr/bin/printenv" || !slices.Equal(h.ran.argv, []string{"printenv", "-0", "--", "x"}) {
		t.Fatalf("ran %+v", h.ran)
	}
	want := []string{"PATH=/usr/bin", "DB_PASS=pw-one", "HOME=/home/demo", "QUOTED=it's", "MULTI=line1\nline2", "log.level=dotted-v", "EMPTY=", "TRAILING=keep"}
	if !slices.Equal(h.ran.env, want) {
		t.Fatalf("env %q\nwant %q", h.ran.env, want)
	}
	noValues(t, "stdout", h.out.String())
	noValues(t, "stderr", h.errb.String())
}

func TestExecOnlyAndFlagsAfterTheName(t *testing.T) {
	h := newHarness(t)
	if code := h.run("exec", "app-dev-env", "-only", "log.level", "--", "env"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	if want := []string{"PATH=/usr/bin", "DB_PASS=old", "HOME=/home/demo", "log.level=dotted-v"}; !slices.Equal(h.ran.env, want) {
		t.Fatalf("env %q", h.ran.env)
	}
}

func TestExecProgramNotFound(t *testing.T) {
	h := newHarness(t)
	h.c.lookPath = func(string) (string, error) { return "", errors.New("not in PATH") }
	if code := h.run("exec", "app-dev-env", "--", "nope"); code != 1 || h.ran != nil || !strings.Contains(h.errb.String(), "nope") {
		t.Fatalf("exit %d %s", code, h.errb.String())
	}
}

func TestTerminalHintKeepsTheFlags(t *testing.T) {
	h := newHarness(t)
	h.c.stdoutTTY = true
	if code := h.run("env", "-config", "/tmp/my dir/config.yaml", "-allow-protected", "app-prod-env", "-only", "DB_PASS"); code != 0 {
		t.Fatalf("exit %d: %s", code, h.errb.String())
	}
	want := `eval "$(berglas-ui env -config '/tmp/my dir/config.yaml' -allow-protected app-prod-env -only DB_PASS)"`
	if !strings.Contains(h.errb.String(), want) {
		t.Fatalf("hint:\n%s\nwant %s", h.errb.String(), want)
	}
	h.c.getenv = func(k string) string { return map[string]string{"SHELL": "/usr/local/bin/fish"}[k] }
	if code := h.run("env", "app-dev-env"); code != 0 || !strings.Contains(h.errb.String(), "berglas-ui env app-dev-env | source") {
		t.Fatalf("fish hint: exit %d %s", code, h.errb.String())
	}
}

func TestKeysNeedNoShell(t *testing.T) {
	h := newHarness(t)
	h.c.getenv = func(k string) string { return map[string]string{"SHELL": "/usr/bin/nu"}[k] }
	if code := h.run("env", "-keys", "worker-env"); code != 0 || h.out.String() != "QUEUE\n" {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
}

func TestShellFlagTakesWhatSHELLDoes(t *testing.T) {
	h := newHarness(t)
	for _, sh := range []string{"ksh", "dash"} {
		if code := h.run("env", "-shell", sh, "worker-env"); code != 0 || h.out.String() != "export QUEUE='worker-v'\n" {
			t.Errorf("-shell %s: exit %d %q %s", sh, code, h.out.String(), h.errb.String())
		}
	}
}

func TestMissingKeysAreSorted(t *testing.T) {
	h := newHarness(t)
	for range 5 {
		if code := h.run("env", "-only", "ZZ,AA,MM", "worker-env"); code != 1 || !strings.Contains(h.errb.String(), "no key AA, MM, ZZ") {
			t.Fatalf("exit %d %s", code, h.errb.String())
		}
	}
}

func TestEnvCommentAfterSpacedEquals(t *testing.T) {
	h := newHarness(t)
	if _, err := h.store.Create(context.Background(), secrets.CreateInput{Backend: secrets.SecretManager, Parent: "demo-project", Name: "comment-env", Plaintext: []byte("A= # a note\nB=#hash\n")}); err != nil {
		t.Fatal(err)
	}
	if code := h.run("env", "comment-env"); code != 0 || h.out.String() != "export A=''\nexport B='#hash'\n" {
		t.Fatalf("exit %d %q %s", code, h.out.String(), h.errb.String())
	}
}

func TestExecPassesTheProgramsExitCode(t *testing.T) {
	h := newHarness(t)
	h.c.execve = func(string, []string, []string) error { return exitCode(7) }
	if code := h.run("exec", "worker-env", "--", "false"); code != 7 || h.errb.Len() != 0 {
		t.Fatalf("exit %d %s", code, h.errb.String())
	}
}
