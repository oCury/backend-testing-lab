package server_test

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/server"
)

// Logs are JSON lines with lower-case levels, like the Node server's (behavioral-contract §1.1).
func TestNewJSONLogger_WritesOneJSONLineWithALowerCaseLevel(t *testing.T) {
	var out bytes.Buffer

	server.NewJSONLogger(&out).Info("server listening", "port", 3000)

	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatalf("output %q is not one JSON line: %v", out.String(), err)
	}
	if line["level"] != "info" || line["msg"] != "server listening" || line["port"] != float64(3000) {
		t.Fatalf("line = %v, want level info, msg and port", line)
	}
}
