//go:build integration

package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/httpapi"
	"github.com/andrecury/backend-testing-lab/go/internal/server"
)

// E2E boundary (testing-strategy §7): the real composition root (server.Compose) behind
// httptest.NewServer, the real pgx repository, the real migrations, PostgreSQL 16 in a container.
// Substituted: email (recording notifier), time (FIXED_NOW), identity (TEST_AUTH_TOKENS).
const (
	tokenA   = "e2e-token-tenant-a"
	tokenB   = "e2e-token-tenant-b"
	fixedNow = "2030-01-15T13:00:00Z"
)

// testModeEnv is the environment of a test-mode server against databaseURL.
func testModeEnv(databaseURL string) map[string]string {
	tokens, _ := json.Marshal(map[string]string{tokenA: string(apptest.TenantA), tokenB: string(apptest.TenantB)})
	return map[string]string{
		"APP_ENV":          "test",
		"PORT":             "0",
		"DATABASE_URL":     databaseURL,
		"FIXED_NOW":        fixedNow,
		"TEST_AUTH_TOKENS": string(tokens),
	}
}

// syncBuffer is a log sink that the server writes to while the test reads it.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type e2eServer struct {
	baseURL  string
	pool     *pgxpool.Pool // the test's own view of the database (row checks, fixtures)
	notifier *apptest.RecordingNotifier
	logs     *syncBuffer
}

// startE2E serves the composed application on an ephemeral port against databaseURL. Cleanups run in
// reverse: the listener closes, then the composition (its pool), then the test's pool.
func startE2E(t *testing.T, databaseURL string, pool *pgxpool.Pool) *e2eServer {
	t.Helper()
	config, err := httpapi.LoadConfig(lookupIn(testModeEnv(databaseURL)))
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}
	e := &e2eServer{pool: pool, notifier: &apptest.RecordingNotifier{}, logs: &syncBuffer{}}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	composition, err := server.Compose(ctx, config, server.Overrides{
		Notifier: e.notifier,
		Logger:   slog.New(slog.NewJSONHandler(e.logs, nil)),
	})
	if err != nil {
		t.Fatalf("Compose: %v", err)
	}
	t.Cleanup(composition.Close)
	listener := httptest.NewServer(composition.Handler)
	t.Cleanup(listener.Close)
	e.baseURL = listener.URL
	return e
}

// newE2E is the common case: the package's container, an emptied table.
func newE2E(t *testing.T) *e2eServer {
	t.Helper()
	return startE2E(t, database.URI, database.NewPool(t))
}

type request struct {
	token       string
	json        any
	raw         string
	contentType string
}

type response struct {
	status      int
	body        string
	contentType string
}

func (e *e2eServer) call(t *testing.T, method, path string, req request) response {
	t.Helper()
	got, err := callURL(t, e.baseURL, method, path, req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return got
}

// callURL does one request. It does not fail the test itself, so goroutines may use it.
func callURL(t *testing.T, baseURL, method, path string, req request) (response, error) {
	body, contentType, err := encodeBody(req)
	if err != nil {
		return response{}, err
	}
	httpRequest, err := http.NewRequestWithContext(t.Context(), method, baseURL+path, body)
	if err != nil {
		return response{}, err
	}
	if contentType != "" {
		httpRequest.Header.Set("Content-Type", contentType)
	}
	if req.token != "" {
		httpRequest.Header.Set("Authorization", "Bearer "+req.token)
	}
	httpResponse, err := http.DefaultClient.Do(httpRequest)
	if err != nil {
		return response{}, err
	}
	defer func() { _ = httpResponse.Body.Close() }()
	raw, err := io.ReadAll(httpResponse.Body)
	if err != nil {
		return response{}, err
	}
	return response{status: httpResponse.StatusCode, body: string(raw), contentType: httpResponse.Header.Get("Content-Type")}, nil
}

func encodeBody(req request) (io.Reader, string, error) {
	if req.json != nil {
		encoded, err := json.Marshal(req.json)
		return bytes.NewReader(encoded), "application/json", err
	}
	if req.raw != "" {
		return strings.NewReader(req.raw), req.contentType, nil
	}
	return http.NoBody, req.contentType, nil
}

type appointmentData struct {
	ID          string `json:"id"`
	DoctorID    string `json:"doctor_id"`
	PatientID   string `json:"patient_id"`
	ScheduledAt string `json:"scheduled_at"`
	Status      string `json:"status"`
}

type envelope[T any] struct {
	Success bool       `json:"success"`
	Data    T          `json:"data"`
	Error   *errorBody `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func decode[T any](t *testing.T, r response) envelope[T] {
	t.Helper()
	if !strings.HasPrefix(r.contentType, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json; body %s", r.contentType, r.body)
	}
	var decoded envelope[T]
	if err := json.Unmarshal([]byte(r.body), &decoded); err != nil {
		t.Fatalf("not an envelope: %v; body %s", err, r.body)
	}
	return decoded
}

func expectError(t *testing.T, r response, status int, code string) {
	t.Helper()
	decoded := decode[*struct{}](t, r)
	if r.status != status || decoded.Success || decoded.Data != nil || decoded.Error == nil ||
		decoded.Error.Code != code || decoded.Error.Message == "" {
		t.Fatalf("response = %d %s, want %d with error code %s in the failure envelope", r.status, r.body, status, code)
	}
}

func slot(scheduledAt string) map[string]any {
	return map[string]any{"doctor_id": string(apptest.Doctor1), "patient_id": string(apptest.Patient1), "scheduled_at": scheduledAt}
}

// rowsAsJSON is every row, as PostgreSQL renders it, ordered by id: the byte-level "nothing changed" check.
func (e *e2eServer) rowsAsJSON(t *testing.T) []string {
	t.Helper()
	rows, err := e.pool.Query(context.Background(), "SELECT row_to_json(a)::text FROM appointments a ORDER BY id")
	if err != nil {
		t.Fatalf("query rows: %v", err)
	}
	defer rows.Close()
	var all []string
	for rows.Next() {
		var row string
		if err := rows.Scan(&row); err != nil {
			t.Fatalf("scan: %v", err)
		}
		all = append(all, row)
	}
	return all
}

func (e *e2eServer) notified(kind string) []string {
	var ids []string
	for _, notification := range e.notifier.Notifications() {
		if notification.Kind == kind {
			ids = append(ids, string(notification.Appointment.ID()))
		}
	}
	return ids
}

func mustMarshal(t *testing.T, value any) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return string(encoded)
}
