package httpapi_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

func cancelPath(id string) string { return "/appointments/" + id + "/cancel" }

func cancellationNotices(h *harness) int {
	count := 0
	for _, notification := range h.notifier.Notifications() {
		if notification.Kind == apptest.KindCancellationNotice {
			count++
		}
	}
	return count
}

// BR5 + D2 at the HTTP boundary: the first cancel transitions and requests one notice; a repeat is an
// idempotent 200 without a second notice.
func TestCancel_CancelsOnceAndAnswersARepeatIdempotently(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	stored := seed(t, h, apptest.Overrides{})
	want := stored
	want.Status = "cancelled"

	first := h.do(t, call{method: http.MethodPost, path: cancelPath(stored.ID), token: tokenA})
	second := h.do(t, call{method: http.MethodPost, path: cancelPath(stored.ID), token: tokenA})

	for _, response := range []struct {
		name string
		code int
		data appointmentData
	}{{"first", first.Code, decodeAppointment(t, first)}, {"second", second.Code, decodeAppointment(t, second)}} {
		if response.code != http.StatusOK || response.data != want {
			t.Fatalf("%s cancel = %d %+v, want 200 %+v", response.name, response.code, response.data, want)
		}
	}
	if got := cancellationNotices(h); got != 1 {
		t.Fatalf("cancellation notices = %d, want exactly 1", got)
	}
}

func TestCancel_RefusesACompletedAppointmentWith409AndNoNotice(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	stored := seed(t, h, apptest.Overrides{Status: domain.StatusCompleted})

	response := h.do(t, call{method: http.MethodPost, path: cancelPath(stored.ID), token: tokenA})

	expectError(t, response, http.StatusConflict, "INVALID_STATE_TRANSITION")
	if got := cancellationNotices(h); got != 0 {
		t.Fatalf("cancellation notices = %d, want 0", got)
	}
}

// BR7: cancelling another tenant's appointment looks exactly like cancelling an unknown id, and
// changes nothing.
func TestCancel_AnswersAnotherTenantsIDByteForByteLikeAnUnknownID(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	stored := seed(t, h, apptest.Overrides{TenantID: apptest.TenantA})

	ofA := h.do(t, call{method: http.MethodPost, path: cancelPath(stored.ID), token: tokenB})
	unknown := h.do(t, call{method: http.MethodPost, path: cancelPath(string(apptest.NewID())), token: tokenB})

	expectError(t, ofA, http.StatusNotFound, "APPOINTMENT_NOT_FOUND")
	if ofA.Body.String() != unknown.Body.String() {
		t.Fatalf("bodies differ:\n%s\n%s", ofA.Body.String(), unknown.Body.String())
	}
	afterwards := h.do(t, call{method: http.MethodGet, path: "/appointments/" + stored.ID, token: tokenA})
	if got := decodeAppointment(t, afterwards); got != stored || cancellationNotices(h) != 0 {
		t.Fatalf("A's appointment = %+v (notices %d), want %+v unchanged", got, cancellationNotices(h), stored)
	}
}

// overOneMiB is a body size beyond the 1 MiB limit of POST /appointments.
const overOneMiB = 1<<20 + 100_000

// Behavioral-contract §4.4: the cancel body is ignored, whatever it is.
func TestCancel_IgnoresItsRequestBody(t *testing.T) {
	bodies := map[string]call{
		"empty JSON object": {body: "{}", contentType: "application/json"},
		"invalid JSON":      {body: "{not json", contentType: "application/json"},
		"plain text":        {body: "hello", contentType: "text/plain"},
		"unknown fields":    {json: map[string]any{"tenant_id": string(apptest.TenantB)}},
		// Over the POST /appointments limit: the limit does not apply to a body nobody reads.
		"plain text over 1 MiB": {body: strings.Repeat("x", overOneMiB), contentType: "text/plain"},
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})
			stored := seed(t, h, apptest.Overrides{})
			body.method, body.path, body.token = http.MethodPost, cancelPath(stored.ID), tokenA

			response := h.do(t, body)

			if response.Code != http.StatusOK || decodeAppointment(t, response).Status != "cancelled" {
				t.Fatalf("status = %d, body %s; want 200 cancelled", response.Code, response.Body.String())
			}
		})
	}
}
