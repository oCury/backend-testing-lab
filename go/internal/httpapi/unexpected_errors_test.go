package httpapi_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// errDatabaseDown carries the kind of detail that must never reach a client.
var errDatabaseDown = errors.New(`dial tcp 127.0.0.1:5432: connect: connection refused (relation "appointments", constraint unique_active_appointment)`)

// ADR-0010: anything unexpected is 500 INTERNAL_ERROR with a generic message; the details go to the
// log only, with the request that failed.
func TestUnexpectedErrors_Are500WithAGenericMessageAndAreLoggedInFull(t *testing.T) {
	endpoints := []call{
		{method: http.MethodPost, path: "/appointments", json: validBody()},
		{method: http.MethodGet, path: "/appointments/" + string(apptest.NewID())},
		{method: http.MethodGet, path: "/doctors/" + string(apptest.Doctor1) + "/appointments"},
		{method: http.MethodPost, path: cancelPath(string(apptest.NewID()))},
	}
	for _, endpoint := range endpoints {
		t.Run(endpoint.method+" "+endpoint.path, func(t *testing.T) {
			h := newHarness(t, harnessOptions{repository: apptest.FailingRepository{Err: errDatabaseDown}})
			endpoint.token = tokenA

			response := h.do(t, endpoint)

			expectError(t, response, http.StatusInternalServerError, "INTERNAL_ERROR")
			for _, leak := range []string{"5432", "refused", "relation", "unique_active_appointment", "dial"} {
				if strings.Contains(response.Body.String(), leak) {
					t.Fatalf("body %s leaks %q", response.Body.String(), leak)
				}
			}
			expectLoggedUnexpectedError(t, h, endpoint)
		})
	}
}

func expectLoggedUnexpectedError(t *testing.T, h *harness, endpoint call) {
	t.Helper()
	entries := h.logger.Entries()
	if len(entries) != 1 || entries[0].Message != "unexpected error while handling a request" {
		t.Fatalf("log entries = %+v, want exactly one unexpected-error entry", entries)
	}
	logged := fmt.Sprint(entries[0].Args...)
	for _, want := range []string{endpoint.method, endpoint.path, errDatabaseDown.Error()} {
		if !strings.Contains(logged, want) {
			t.Fatalf("log args %q do not contain %q", logged, want)
		}
	}
}

// BR9 at the HTTP layer: the insert committed, the notifier failed → still 201, and the failure is logged.
func TestCreate_BR9_AnswersCreatedWhenTheNotifierFails(t *testing.T) {
	h := newHarness(t, harnessOptions{notifier: &apptest.RecordingNotifier{Err: errors.New("smtp down")}})

	response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: validBody()})

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
	}
	if entries := h.logger.Entries(); len(entries) != 1 || !strings.Contains(fmt.Sprint(entries[0].Args...), "smtp down") {
		t.Fatalf("log entries = %+v, want one entry with the notifier failure", entries)
	}
}

// panickingRepository stands for a bug: every call panics.
type panickingRepository struct{ apptest.FailingRepository }

func (panickingRepository) FindByID(context.Context, domain.TenantID, domain.AppointmentID) (domain.Appointment, bool, error) {
	panic("index out of range [3] with length 3")
}

// A panic is a bug, and a bug is "anything unexpected" (behavioral-contract §5): 500 INTERNAL_ERROR in
// the envelope, logged, instead of net/http's dropped connection.
func TestUnexpectedErrors_APanicIs500AndIsLogged(t *testing.T) {
	h := newHarness(t, harnessOptions{repository: panickingRepository{}})

	response := h.do(t, call{method: http.MethodGet, path: "/appointments/" + string(apptest.NewID()), token: tokenA})

	expectError(t, response, http.StatusInternalServerError, "INTERNAL_ERROR")
	if entries := h.logger.Entries(); len(entries) != 1 || !strings.Contains(fmt.Sprint(entries[0].Args...), "index out of range") {
		t.Fatalf("log entries = %+v, want one entry with the panic value", entries)
	}
}
