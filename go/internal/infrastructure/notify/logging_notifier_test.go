package notify_test

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/notify"
)

// The email stand-in (spec §8.3, behavioral-contract §1.1): one JSON log line per request, with the same
// message and field names as the Node server, so the conformance suite can count notifications.
func TestLoggingNotifier_LogsOneLinePerRequestWithTheAppointmentsIDs(t *testing.T) {
	appointment := apptest.StoredAppointment(t, apptest.Overrides{})
	cases := []struct {
		kind    string
		request func(*notify.LoggingNotifier) error
	}{
		{"confirmation", func(n *notify.LoggingNotifier) error { return n.RequestConfirmation(context.Background(), appointment) }},
		{"cancellation_notice", func(n *notify.LoggingNotifier) error {
			return n.RequestCancellationNotice(context.Background(), appointment)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.kind, func(t *testing.T) {
			var out bytes.Buffer
			notifier := notify.NewLoggingNotifier(slog.New(slog.NewJSONHandler(&out, nil)))

			if err := tc.request(notifier); err != nil {
				t.Fatalf("request error = %v", err)
			}

			var line map[string]any
			if err := json.Unmarshal(out.Bytes(), &line); err != nil {
				t.Fatalf("log output %q is not one JSON line: %v", out.String(), err)
			}
			want := map[string]any{
				"msg":           tc.kind + " requested (email stand-in: logged, not sent)",
				"notification":  tc.kind,
				"appointmentId": string(appointment.ID()),
				"tenantId":      string(appointment.TenantID()),
				"doctorId":      string(appointment.DoctorID()),
				"patientId":     string(appointment.PatientID()),
				"scheduledAt":   "2030-01-15T14:00:00.000Z",
				"level":         "INFO",
			}
			for key, value := range want {
				if line[key] != value {
					t.Errorf("%s = %v, want %v (line %s)", key, line[key], value, out.String())
				}
			}
		})
	}
}
