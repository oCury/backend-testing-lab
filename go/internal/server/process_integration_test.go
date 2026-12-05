//go:build integration

package server_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/server"
)

const outputDeadline = 10 * time.Second

// logLines collects JSON log lines as the server writes them.
type logLines struct{ buffer syncBuffer }

func (l *logLines) Write(p []byte) (int, error) { return l.buffer.Write(p) }

// waitFor returns the first JSON line whose msg equals message.
func (l *logLines) waitFor(t *testing.T, message string, exited <-chan struct{}) map[string]any {
	t.Helper()
	deadline := time.Now().Add(outputDeadline)
	for {
		for _, line := range strings.Split(l.buffer.String(), "\n") {
			var entry map[string]any
			if json.Unmarshal([]byte(line), &entry) == nil && entry["msg"] == message {
				return entry
			}
		}
		select {
		case <-exited:
			t.Fatalf("the server exited without logging %q; output:\n%s", message, l.buffer.String())
		default:
		}
		if time.Now().After(deadline) {
			t.Fatalf("no %q log line within %v; output:\n%s", message, outputDeadline, l.buffer.String())
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func baseURLOf(t *testing.T, listening map[string]any) string {
	t.Helper()
	port, ok := listening["port"].(float64)
	if !ok || port <= 0 {
		t.Fatalf("listening line %v has no port", listening)
	}
	return fmt.Sprintf("http://127.0.0.1:%d", int(port))
}

// server.Run in-process: listens on an ephemeral port, serves, logs the email stand-in, and returns 0
// when its context ends (the signal, in cmd/api).
func TestE2E_Run_ServesUntilItsContextEndsThenStopsGracefully(t *testing.T) {
	database.NewPool(t) // empties the table
	var stdout logLines
	var stderr syncBuffer
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	exited := make(chan struct{})
	var code int
	go func() {
		defer close(exited)
		code = server.Run(ctx, lookupIn(testModeEnv(database.URI)), &stdout, &stderr)
	}()

	baseURL := baseURLOf(t, stdout.waitFor(t, "server listening", exited))
	created, err := callURL(t, baseURL, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")})
	// Checked before waiting for the log line, so a failed request reports its own cause.
	if err != nil || created.status != http.StatusCreated {
		stop()
		<-exited
		t.Fatalf("create = %+v, %v; want 201; output:\n%s", created, err, stdout.buffer.String())
	}
	confirmation := stdout.waitFor(t, "confirmation requested (email stand-in: logged, not sent)", exited)
	stop()
	<-exited

	if confirmation["level"] != "info" || confirmation["appointmentId"] != decode[appointmentData](t, created).Data.ID {
		t.Fatalf("confirmation log = %v, want level info and the created id", confirmation)
	}
	if code != server.ExitSuccess || !strings.Contains(stdout.buffer.String(), `"msg":"server stopped"`) || stderr.String() != "" {
		t.Fatalf("Run() = %d, stderr %q; want 0 and a 'server stopped' line", code, stderr.String())
	}
}

// buildAPI compiles cmd/api once per test into a temporary directory.
func buildAPI(t *testing.T) string {
	t.Helper()
	binary := filepath.Join(t.TempDir(), "api")
	build := exec.CommandContext(t.Context(), "go", "build", "-o", binary, "github.com/andrecury/backend-testing-lab/go/cmd/api")
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("go build ./cmd/api: %v\n%s", err, output)
	}
	return binary
}

type process struct {
	cmd    *exec.Cmd
	stdout *logLines
	stderr *syncBuffer
	exited chan struct{}
}

// spawn runs the binary with ONLY the given environment (plus PATH), so nothing from the developer's
// shell leaks into the test.
func spawn(t *testing.T, binary string, env map[string]string) *process {
	t.Helper()
	p := &process{cmd: exec.Command(binary), stdout: &logLines{}, stderr: &syncBuffer{}, exited: make(chan struct{})}
	p.cmd.Env = []string{"PATH=/usr/bin:/bin"}
	for name, value := range env {
		p.cmd.Env = append(p.cmd.Env, name+"="+value)
	}
	p.cmd.Stdout, p.cmd.Stderr = p.stdout, p.stderr
	if err := p.cmd.Start(); err != nil {
		t.Fatalf("start %s: %v", binary, err)
	}
	go func() {
		_ = p.cmd.Wait()
		close(p.exited)
	}()
	t.Cleanup(func() {
		_ = p.cmd.Process.Kill()
		<-p.exited
	})
	return p
}

func (p *process) exitCode(t *testing.T) int {
	t.Helper()
	select {
	case <-p.exited:
		return p.cmd.ProcessState.ExitCode()
	case <-time.After(outputDeadline):
		t.Fatalf("the process did not exit within %v", outputDeadline)
		return -1
	}
}

func TestE2E_Process_RefusesToStartWithTestOnlySettingsOutsideTestMode(t *testing.T) {
	binary := buildAPI(t)
	production := map[string]string{"APP_ENV": "production", "PORT": "0", "DATABASE_URL": unreachableDatabaseURL}
	for variable, value := range map[string]string{"FIXED_NOW": fixedNow, "TEST_AUTH_TOKENS": `{"t":"` + string(apptest.TenantA) + `"}`} {
		t.Run(variable, func(t *testing.T) {
			p := spawn(t, binary, withEnv(production, variable, value))

			code := p.exitCode(t)

			if code != server.ExitFailure || !strings.Contains(p.stderr.String(), variable) || strings.Contains(p.stdout.buffer.String(), "server listening") {
				t.Fatalf("exit %d, stderr %q, stdout %q; want 1 naming %s, never listening", code, p.stderr.String(), p.stdout.buffer.String(), variable)
			}
		})
	}
}

func TestE2E_Process_ServesAndExits0OnSIGTERM(t *testing.T) {
	database.NewPool(t)
	p := spawn(t, buildAPI(t), testModeEnv(database.URI))
	baseURL := baseURLOf(t, p.stdout.waitFor(t, "server listening", p.exited))

	created, err := callURL(t, baseURL, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")})
	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("SIGTERM: %v", err)
	}
	code := p.exitCode(t)

	if err != nil || created.status != http.StatusCreated {
		t.Fatalf("create = %+v, %v; want 201", created, err)
	}
	if code != server.ExitSuccess || !strings.Contains(p.stdout.buffer.String(), `"msg":"server stopped"`) {
		t.Fatalf("exit %d, stdout %s; want 0 after 'server stopped'", code, p.stdout.buffer.String())
	}
}
