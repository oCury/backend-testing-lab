package httpapi_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/httpapi"
)

// HTTP component tests (testing-strategy §1): the real handler, served through httptest.NewRecorder,
// over the in-memory fake, a fixed clock and recording doubles. No network, no Docker.
const (
	tokenA = "token-tenant-a"
	tokenB = "token-tenant-b"
)

// now is the fixed clock of every component test: 2030-01-15T13:00:00Z.
var now = time.Date(2030, time.January, 15, 13, 0, 0, 0, time.UTC)

type harness struct {
	handler  http.Handler
	repo     application.AppointmentRepository
	notifier *apptest.RecordingNotifier
	logger   *apptest.RecordingLogger
}

type harnessOptions struct {
	repository application.AppointmentRepository
	notifier   *apptest.RecordingNotifier
}

func newHarness(t *testing.T, opts harnessOptions) *harness {
	t.Helper()
	h := &harness{repo: opts.repository, notifier: opts.notifier, logger: &apptest.RecordingLogger{}}
	if h.repo == nil {
		h.repo = apptest.NewInMemoryRepository()
	}
	if h.notifier == nil {
		h.notifier = &apptest.RecordingNotifier{}
	}
	service := application.NewAppointmentService(application.Dependencies{
		Repository: h.repo,
		Notifier:   h.notifier,
		Clock:      apptest.FixedClock{At: now},
		Logger:     h.logger,
	})
	h.handler = httpapi.NewHandler(httpapi.Dependencies{
		Service: service,
		Auth:    httpapi.NewStaticTokenAuth(map[string]domain.TenantID{tokenA: apptest.TenantA, tokenB: apptest.TenantB}),
		Logger:  h.logger,
	})
	return h
}

// call describes one request. Without JSON and Body the request has no body at all.
type call struct {
	method      string
	path        string
	token       string // "" = no Authorization header
	header      map[string]string
	json        any    // marshalled, with Content-Type: application/json
	body        string // raw body, sent as is
	contentType string
}

func (h *harness) do(t *testing.T, c call) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(c.method, c.path, requestBody(t, c))
	if c.json != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if c.contentType != "" {
		request.Header.Set("Content-Type", c.contentType)
	}
	if c.token != "" {
		request.Header.Set("Authorization", "Bearer "+c.token)
	}
	for name, value := range c.header {
		request.Header.Set(name, value)
	}
	recorder := httptest.NewRecorder()
	h.handler.ServeHTTP(recorder, request)
	return recorder
}

func requestBody(t *testing.T, c call) io.Reader {
	t.Helper()
	if c.json != nil {
		encoded, err := json.Marshal(c.json)
		if err != nil {
			t.Fatalf("marshal request: %v", err)
		}
		return strings.NewReader(string(encoded))
	}
	if c.body != "" {
		return strings.NewReader(c.body)
	}
	return http.NoBody
}

// envelope is the decoded response body (behavioral-contract §3).
type envelope struct {
	Success bool            `json:"success"`
	Data    json.RawMessage `json:"data"`
	Error   *errorBody      `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type appointmentData struct {
	ID          string `json:"id"`
	DoctorID    string `json:"doctor_id"`
	PatientID   string `json:"patient_id"`
	ScheduledAt string `json:"scheduled_at"`
	Status      string `json:"status"`
}

func decodeEnvelope(t *testing.T, recorder *httptest.ResponseRecorder) envelope {
	t.Helper()
	if got := recorder.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json", got)
	}
	var decoded envelope
	if err := json.Unmarshal(recorder.Body.Bytes(), &decoded); err != nil {
		t.Fatalf("response is not a JSON envelope: %v; body %q", err, recorder.Body.String())
	}
	return decoded
}

func decodeAppointment(t *testing.T, recorder *httptest.ResponseRecorder) appointmentData {
	t.Helper()
	decoded := decodeEnvelope(t, recorder)
	var data appointmentData
	if err := json.Unmarshal(decoded.Data, &data); err != nil {
		t.Fatalf("data is not an appointment: %v; body %q", err, recorder.Body.String())
	}
	return data
}

// expectError checks status, the failure envelope and the stable code; the message is free text.
func expectError(t *testing.T, recorder *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if recorder.Code != status {
		t.Fatalf("status = %d, want %d; body %s", recorder.Code, status, recorder.Body.String())
	}
	decoded := decodeEnvelope(t, recorder)
	if decoded.Success || string(decoded.Data) != "null" || decoded.Error == nil {
		t.Fatalf("body = %s, want {success:false, data:null, error:{…}}", recorder.Body.String())
	}
	if decoded.Error.Code != code || decoded.Error.Message == "" {
		t.Fatalf("error = %+v, want code %s with a message", *decoded.Error, code)
	}
}

func validBody() map[string]any {
	return map[string]any{
		"doctor_id":    string(apptest.Doctor1),
		"patient_id":   string(apptest.Patient1),
		"scheduled_at": "2030-01-15T14:00:00Z",
	}
}

func withField(body map[string]any, name string, value any) map[string]any {
	copied := make(map[string]any, len(body)+1)
	for key, existing := range body {
		copied[key] = existing
	}
	copied[name] = value
	return copied
}

func mustJSON(t *testing.T, value any) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return string(encoded)
}
