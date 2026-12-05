package server_test

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/server"
)

const unreachableDatabaseURL = "postgres://nobody:nothing@127.0.0.1:1/never"

func lookupIn(env map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) {
		value, ok := env[name]
		return value, ok
	}
}

// Behavioral-contract §1.1: a test-only setting outside APP_ENV=test (or any invalid value) → one line
// on stderr naming the variable, exit code 1, and the server never listens.
func TestRun_RefusesToStartOnAConfigurationError(t *testing.T) {
	production := map[string]string{"APP_ENV": "production", "PORT": "0", "DATABASE_URL": unreachableDatabaseURL}
	cases := map[string]map[string]string{
		"FIXED_NOW":        withEnv(production, "FIXED_NOW", "2030-01-15T13:00:00Z"),
		"TEST_AUTH_TOKENS": withEnv(production, "TEST_AUTH_TOKENS", `{"t":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}`),
		"PORT":             withEnv(production, "PORT", "http"),
	}
	for variable, env := range cases {
		t.Run(variable, func(t *testing.T) {
			var stdout, stderr bytes.Buffer

			code := server.Run(context.Background(), lookupIn(env), &stdout, &stderr)

			lines := strings.Split(strings.TrimSuffix(stderr.String(), "\n"), "\n")
			if code != 1 || len(lines) != 1 || !strings.Contains(lines[0], variable) || stdout.Len() != 0 {
				t.Fatalf("Run() = %d, stderr %q, stdout %q; want 1, one line naming %s, nothing on stdout", code, stderr.String(), stdout.String(), variable)
			}
		})
	}
}

// A URL that passes the shared checks but that pgx still cannot parse is the same configuration error:
// one stderr line naming DATABASE_URL (never its value), exit code 1, never listening.
func TestRun_RefusesToStartWhenTheDriverCannotParseTheDatabaseURL(t *testing.T) {
	env := map[string]string{"APP_ENV": "production", "PORT": "0", "DATABASE_URL": "postgres://u:s3cret@db/x?connect_timeout=soon"}
	var stdout, stderr bytes.Buffer

	code := server.Run(context.Background(), lookupIn(env), &stdout, &stderr)

	lines := strings.Split(strings.TrimSuffix(stderr.String(), "\n"), "\n")
	if code != 1 || len(lines) != 1 || !strings.Contains(lines[0], "DATABASE_URL") || strings.Contains(stderr.String(), "s3cret") || stdout.Len() != 0 {
		t.Fatalf("Run() = %d, stderr %q, stdout %q; want 1, one line naming DATABASE_URL, nothing on stdout", code, stderr.String(), stdout.String())
	}
}

func withEnv(env map[string]string, name, value string) map[string]string {
	copied := make(map[string]string, len(env)+1)
	for key, existing := range env {
		copied[key] = existing
	}
	copied[name] = value
	return copied
}
