package secrets

import (
	"errors"
	"testing"
)

func TestParseRef(t *testing.T) {
	ok := map[string]Ref{
		"berglas://demo-bucket/app-env":        {Backend: Storage, Parent: "demo-bucket", Name: "app-env"},
		"berglas://demo-bucket/team/app-env#7": {Backend: Storage, Parent: "demo-bucket", Name: "team/app-env", Version: "7"},
		"sm://demo-project/app-env":            {Backend: SecretManager, Parent: "demo-project", Name: "app-env"},
		"sm://demo-project/app-env#3":          {Backend: SecretManager, Parent: "demo-project", Name: "app-env", Version: "3"},
	}
	for in, want := range ok {
		got, err := ParseRef(in)
		if err != nil || got != want {
			t.Errorf("ParseRef(%q) = %+v, %v; want %+v", in, got, err, want)
		}
		if got.String() != in {
			t.Errorf("%+v.String() = %q, want %q", got, got.String(), in)
		}
	}
	for _, in := range []string{"app-env", "sm://demo-project/app-env?destination=tempfile", "https://example.com/x"} {
		if _, err := ParseRef(in); !errors.Is(err, ErrInvalid) {
			t.Errorf("ParseRef(%q): err = %v, want ErrInvalid", in, err)
		}
	}
}

func TestRefStringOmitsLatest(t *testing.T) {
	r := Ref{Backend: SecretManager, Parent: "demo-project", Name: "app-env", Version: "latest"}
	if r.String() != "sm://demo-project/app-env" {
		t.Fatal(r.String())
	}
}
