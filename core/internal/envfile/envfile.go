// Package envfile reads secrets that are .env files the way the ui does
// (ui/src/core/envfile.ts), and turns their values into what a program
// should see and into text a shell reads back exactly.
package envfile

import (
	"errors"
	"regexp"
	"strings"
)

// pair matches envfile.ts PAIR: optional export, KEY, =, value (which may span lines).
// The space it takes after = is kept apart, so Pair.Value can tell
// `KEY= # note` (a comment) from `KEY=#hash` (a value).
var pair = regexp.MustCompile(`^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=([ \t]?)((?s:.*))$`)

// nextKey is envfile.ts NEXT_KEY without its lookahead: a line starting another
// KEY=, unless all after the = is more = and spaces (a base64 line's padding).
var nextKey = regexp.MustCompile(`^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=(.*)$`)

var shellName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func startsKey(line string) bool {
	m := nextKey.FindStringSubmatch(line)
	return m != nil && strings.TrimSpace(strings.TrimLeft(m[1], "=")) != ""
}

// closeAt is where the first unescaped q in s is, from `from`; -1 if none (\ escapes inside "…" only).
func closeAt(s string, from int, q byte) int {
	for i := from; i < len(s); i++ {
		if q == '"' && s[i] == '\\' {
			i++
		} else if s[i] == q {
			return i
		}
	}
	return -1
}

type line struct {
	text string
	at   int // the file line it starts on, from 1
}

// lines splits a .env text into logical lines as envfile.ts logicalLines
// does: a quoted value left open on its line runs on to the line with the
// closing quote, unless a line starting another key or the end comes first.
// Line endings are dropped, except \n inside a value.
func lines(text string) []line {
	phys := strings.Split(text, "\n")
	for i := range phys {
		phys[i] = strings.TrimSuffix(phys[i], "\r")
	}
	var out []line
	for i := 0; i < len(phys); i++ {
		end := i
		if m := pair.FindStringSubmatch(phys[i]); m != nil && len(m[3]) > 0 && (m[3][0] == '"' || m[3][0] == '\'') && closeAt(m[3], 1, m[3][0]) < 0 {
			for j := i + 1; j < len(phys); j++ {
				if startsKey(phys[j]) {
					break
				}
				if closeAt(phys[j], 0, m[3][0]) >= 0 {
					end = j
					break
				}
			}
		}
		out = append(out, line{strings.Join(phys[i:end+1], "\n"), i + 1})
		i = end
	}
	return out
}

// Pair is one key and its value as written.
type Pair struct {
	Key string
	// Raw is the value as the ui shows it: after KEY= and one space or tab,
	// quotes included
	Raw  string
	Line int // where the line that set it starts, from 1
	// after is everything after the =
	after string
}

// Value is the value a program sees (see Decode).
func (p Pair) Value() (string, error) { return Decode(p.after) }

// Parse returns a .env text's keys the way the ui reads them: the last line
// for a key wins, keys in first-seen order. ok is false unless at least 80%
// of the non-blank, non-comment lines are KEY=value (envfile.ts looksLikeEnv).
func Parse(text string) (pairs []Pair, ok bool) {
	idx := map[string]int{}
	total, matched := 0, 0
	for _, l := range lines(text) {
		t := strings.TrimSpace(l.text)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		total++
		m := pair.FindStringSubmatch(l.text)
		if m == nil {
			continue
		}
		matched++
		p := Pair{Key: m[1], Raw: m[3], Line: l.at, after: m[2] + m[3]}
		if i, seen := idx[p.Key]; seen {
			pairs[i] = p
		} else {
			idx[p.Key] = len(pairs)
			pairs = append(pairs, p)
		}
	}
	return pairs, total > 0 && matched*5 >= total*4
}

// StripQuotes drops one matching pair of surrounding quotes, like ui/src/core/diff.ts.
func StripQuotes(v string) string {
	if len(v) >= 2 && (v[0] == '"' || v[0] == '\'') && v[len(v)-1] == v[0] {
		return v[1 : len(v)-1]
	}
	return v
}

// Decode turns the text after KEY= into the value a program sees, as
// dotenv loaders read it:
//   - '…' is taken as written;
//   - "…" turns \n, \r, \t, \" and \\ into the characters they stand for and
//     keeps any other backslash as it is;
//   - an unquoted value ends at a # that follows a space or tab (so
//     `KEY= # note` is empty, while `KEY=#hash` is "#hash"), and is trimmed.
//
// After a closing quote only spaces and a # comment may follow. Nothing is
// ever expanded: $VAR stays as written. Errors never contain the value.
func Decode(after string) (string, error) {
	raw := strings.TrimLeft(after, " \t")
	if raw == "" || (raw[0] == '#' && len(raw) < len(after)) {
		return "", nil
	}
	q := raw[0]
	if q != '"' && q != '\'' {
		for i := 1; i < len(raw); i++ {
			if raw[i] == '#' && (raw[i-1] == ' ' || raw[i-1] == '\t') {
				raw = raw[:i]
				break
			}
		}
		return strings.TrimRight(raw, " \t"), nil
	}
	end := closeAt(raw, 1, q)
	if end < 0 {
		return "", errors.New("its opening quote is never closed")
	}
	if rest := strings.TrimLeft(raw[end+1:], " \t"); rest != "" && rest[0] != '#' {
		return "", errors.New("there is text after its closing quote")
	}
	inner := raw[1:end]
	if q == '\'' {
		return inner, nil
	}
	var b strings.Builder
	for i := 0; i < len(inner); i++ {
		c := inner[i]
		if c != '\\' || i+1 == len(inner) {
			b.WriteByte(c)
			continue
		}
		switch n := inner[i+1]; n {
		case 'n':
			b.WriteByte('\n')
		case 'r':
			b.WriteByte('\r')
		case 't':
			b.WriteByte('\t')
		case '"', '\\':
			b.WriteByte(n)
		default:
			b.WriteByte(c)
			b.WriteByte(n)
		}
		i++
	}
	return b.String(), nil
}

// IsShellName reports whether k can be a shell variable: letters, digits
// and _, not starting with a digit. A .env key may also hold . and -.
func IsShellName(k string) bool { return shellName.MatchString(k) }

// QuotePOSIX quotes v for sh, bash and zsh: single quotes, where each ' in v
// closes the quote, adds an escaped quote and opens a new one. Nothing inside
// is expanded, line breaks included.
func QuotePOSIX(v string) string {
	return "'" + strings.ReplaceAll(v, "'", `'\''`) + "'"
}

// QuoteFish quotes v for fish: single quotes, inside which only \\ and \'
// are escapes.
func QuoteFish(v string) string {
	return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(v) + "'"
}

// Shell writes the commands that set a variable in one kind of shell.
type Shell struct {
	quote func(string) string
	set   string // the command before the name, e.g. "export "
	sep   string // between the name and the quoted value
	fish  bool
}

var (
	posix = Shell{quote: QuotePOSIX, set: "export ", sep: "="}
	fish  = Shell{quote: QuoteFish, set: "set -gx ", sep: " ", fish: true}
)

// ShellNamed is the syntax for a shell by its program name (sh, bash, zsh,
// ksh, dash or fish); ok is false for any other.
func ShellNamed(name string) (s Shell, ok bool) {
	switch name {
	case "sh", "bash", "zsh", "ksh", "dash":
		return posix, true
	case "fish":
		return fish, true
	}
	return Shell{}, false
}

// Set is one line that sets the variable k to v, quoted so the shell reads
// it back exactly. k must be a shell name (IsShellName).
func (s Shell) Set(k, v string) string { return s.set + k + s.sep + s.quote(v) + "\n" }

// Quote quotes v so this shell reads it back exactly.
func (s Shell) Quote(v string) string { return s.quote(v) }

// LoadHint is how to run a command whose output is Set lines in this shell.
func (s Shell) LoadHint(cmd string) string {
	if s.fish {
		return cmd + " | source"
	}
	return `eval "$(` + cmd + `)"`
}
