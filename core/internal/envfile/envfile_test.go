package envfile

import (
	"os/exec"
	"strings"
	"testing"
)

func TestParseLastWinsAndThreshold(t *testing.T) {
	pairs, ok := Parse("# c\nA=1\nexport B='x'\nA=2\r\n")
	if !ok || len(pairs) != 2 || pairs[0].Key != "A" || pairs[0].Raw != "2" || pairs[1].Raw != "'x'" {
		t.Fatalf("got %+v ok=%v", pairs, ok)
	}
	if pairs[0].Line != 4 || pairs[1].Line != 3 {
		t.Fatalf("lines: %+v", pairs)
	}
	if _, ok := Parse("not an env file\nreally not\nA=1\n"); ok {
		t.Fatal("one pair in three lines is not an env file")
	}
	if _, ok := Parse("\n# only a comment\n"); ok {
		t.Fatal("no pairs is not an env file")
	}
}

func TestParseMultiLineValues(t *testing.T) {
	pem := "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nAB==\n-----END PRIVATE KEY-----"
	pairs, ok := Parse("A=1\r\nKEY=\"" + strings.ReplaceAll(pem, "\n", "\r\n") + "\"\r\nB=2\r\n")
	if !ok || len(pairs) != 3 || pairs[1].Key != "KEY" || pairs[1].Raw != `"`+pem+`"` || pairs[2].Key != "B" || pairs[2].Line != 6 {
		t.Fatalf("got %+v ok=%v", pairs, ok)
	}
	// an unclosed quote doesn't swallow the keys after it
	pairs, ok = Parse("A=\"open\nB=\"x\"\nC=3\n")
	if !ok || len(pairs) != 3 || pairs[1].Key != "B" || pairs[2].Key != "C" {
		t.Fatalf("unclosed: got %+v ok=%v", pairs, ok)
	}
}

func TestStripQuotes(t *testing.T) {
	for in, want := range map[string]string{`"x"`: "x", `'x'`: "x", `"x'`: `"x'`, `x`: "x", `"`: `"`, ``: ``} {
		if got := StripQuotes(in); got != want {
			t.Errorf("StripQuotes(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDecode(t *testing.T) {
	ok := []struct{ raw, want string }{
		{``, ``},
		{`plain`, `plain`},
		{`  padded  `, `padded`},
		{`value # a comment`, `value`},
		{"value\t# a comment", `value`},
		{`pass#word`, `pass#word`},
		{`#starts-with-hash`, `#starts-with-hash`},
		{`'single $HOME \n "x"'`, `single $HOME \n "x"`},
		{`'kept' # comment`, `kept`},
		{`"a\nb\tc\rd\"e\\f"`, "a\nb\tc\rd\"e\\f"},
		{`"unknown \q and $HOME"`, `unknown \q and $HOME`},
		{`"two` + "\n" + `lines"`, "two\nlines"},
		{`"x"   `, `x`},
		{`""`, ``},
		{`''`, ``},
	}
	for _, c := range ok {
		got, err := Decode(c.raw)
		if err != nil || got != c.want {
			t.Errorf("Decode(%q) = %q, %v; want %q", c.raw, got, err, c.want)
		}
	}
	for _, raw := range []string{`"never closed`, `'never closed`, `"closed" then more`, `'closed'x`} {
		if _, err := Decode(raw); err == nil {
			t.Errorf("Decode(%q): want an error", raw)
		}
	}
}

func TestDecodeErrorsNeverHoldTheValue(t *testing.T) {
	_, err := Decode(`"s3cr3t-value never closed`)
	if err == nil || strings.Contains(err.Error(), "s3cr3t") {
		t.Fatalf("err = %v", err)
	}
}

func TestIsShellName(t *testing.T) {
	for k, want := range map[string]bool{"A": true, "_a1": true, "A_B": true, "a.b": false, "a-b": false, "1A": false, "": false} {
		if IsShellName(k) != want {
			t.Errorf("IsShellName(%q) != %v", k, want)
		}
	}
}

// awkward values every shell must read back byte for byte
var awkward = []string{
	"",
	"plain",
	"it's",
	`a\b`,
	`\'`,
	`'\''`,
	"$HOME `date` $(date) !1 * ?",
	"two\nlines\n",
	"tab\there",
	`"double"`,
	"ends with backslash\\",
	"ünïcødé ✓",
}

func TestQuoteRoundTripsInRealShells(t *testing.T) {
	shells := []struct {
		name  string
		quote func(string) string
		set   func(k, q string) string
		print string
	}{
		{"sh", QuotePOSIX, func(k, q string) string { return "export " + k + "=" + q }, `printf '%s' "$V"`},
		{"bash", QuotePOSIX, func(k, q string) string { return "export " + k + "=" + q }, `printf '%s' "$V"`},
		{"zsh", QuotePOSIX, func(k, q string) string { return "export " + k + "=" + q }, `printf '%s' "$V"`},
		{"fish", QuoteFish, func(k, q string) string { return "set -gx " + k + " " + q }, `printf '%s' "$V"`},
	}
	for _, sh := range shells {
		t.Run(sh.name, func(t *testing.T) {
			path, err := exec.LookPath(sh.name)
			if err != nil {
				t.Skipf("%s is not installed; its quoting is not checked here", sh.name)
			}
			for _, v := range awkward {
				script := sh.set("V", sh.quote(v)) + "\n" + sh.print
				out, err := exec.Command(path, "-c", script).Output()
				if err != nil {
					t.Fatalf("%q: %v", v, err)
				}
				if string(out) != v {
					t.Errorf("%q came back as %q", v, out)
				}
			}
		})
	}
}
