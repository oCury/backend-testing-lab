package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

func TestCreate_Returns201WithTheAppointmentInTheSuccessEnvelope(t *testing.T) {
	h := newHarness(t, harnessOptions{})

	response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: validBody()})

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
	}
	decoded := decodeEnvelope(t, response)
	if !decoded.Success || decoded.Error != nil {
		t.Fatalf("body = %s, want success:true, error:null", response.Body.String())
	}
	got := decodeAppointment(t, response)
	want := appointmentData{
		ID:          got.ID,
		DoctorID:    string(apptest.Doctor1),
		PatientID:   string(apptest.Patient1),
		ScheduledAt: "2030-01-15T14:00:00.000Z",
		Status:      "scheduled",
	}
	if got != want || len(got.ID) != uuidLength {
		t.Fatalf("data = %+v, want %+v with a 36-character id", got, want)
	}
}

const uuidLength = 36

func seed(t *testing.T, h *harness, overrides apptest.Overrides) appointmentData {
	t.Helper()
	appointment := apptest.StoredAppointment(t, overrides)
	if err := h.repo.Create(context.Background(), appointment); err != nil {
		t.Fatalf("seed: %v", err)
	}
	return appointmentData{
		ID:          string(appointment.ID()),
		DoctorID:    string(appointment.DoctorID()),
		PatientID:   string(appointment.PatientID()),
		ScheduledAt: appointment.ScheduledAt().Format("2006-01-02T15:04:05.000Z"),
		Status:      string(appointment.Status()),
	}
}

func TestGetByID_ReturnsTheTenantsAppointmentInAnyStatus(t *testing.T) {
	for _, status := range []domain.Status{domain.StatusScheduled, domain.StatusCancelled, domain.StatusCompleted} {
		t.Run(string(status), func(t *testing.T) {
			h := newHarness(t, harnessOptions{})
			stored := seed(t, h, apptest.Overrides{Status: status})

			response := h.do(t, call{method: http.MethodGet, path: "/appointments/" + stored.ID, token: tokenA})

			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200; body %s", response.Code, response.Body.String())
			}
			if got := decodeAppointment(t, response); got != stored {
				t.Fatalf("data = %+v, want %+v", got, stored)
			}
		})
	}
}

// BR7: another tenant's id is indistinguishable from an id that does not exist.
func TestGetByID_AnswersAnotherTenantsIDByteForByteLikeAnUnknownID(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	stored := seed(t, h, apptest.Overrides{TenantID: apptest.TenantA})

	ofA := h.do(t, call{method: http.MethodGet, path: "/appointments/" + stored.ID, token: tokenB})
	unknown := h.do(t, call{method: http.MethodGet, path: "/appointments/" + string(apptest.NewID()), token: tokenB})

	expectError(t, ofA, http.StatusNotFound, "APPOINTMENT_NOT_FOUND")
	expectError(t, unknown, http.StatusNotFound, "APPOINTMENT_NOT_FOUND")
	if ofA.Body.String() != unknown.Body.String() {
		t.Fatalf("bodies differ:\n%s\n%s", ofA.Body.String(), unknown.Body.String())
	}
}

func decodeList(t *testing.T, response *httptest.ResponseRecorder) []appointmentData {
	t.Helper()
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body %s", response.Code, response.Body.String())
	}
	var list []appointmentData
	if err := json.Unmarshal(decodeEnvelope(t, response).Data, &list); err != nil {
		t.Fatalf("data is not a list: %v; body %s", err, response.Body.String())
	}
	return list
}

func TestListForDoctor_ReturnsOnlyTheTenantsScheduledAppointmentsForThatDoctorAscending(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	late := seed(t, h, apptest.Overrides{ScheduledAt: apptest.Slot1400.Add(2 * time.Hour)})
	early := seed(t, h, apptest.Overrides{ScheduledAt: apptest.Slot1400})
	seed(t, h, apptest.Overrides{ScheduledAt: apptest.Slot1400.Add(time.Hour), Status: domain.StatusCancelled})
	seed(t, h, apptest.Overrides{ScheduledAt: apptest.Slot1400.Add(3 * time.Hour), Status: domain.StatusCompleted})
	seed(t, h, apptest.Overrides{DoctorID: apptest.Doctor2})
	seed(t, h, apptest.Overrides{TenantID: apptest.TenantB})

	list := decodeList(t, h.do(t, call{method: http.MethodGet, path: "/doctors/" + string(apptest.Doctor1) + "/appointments", token: tokenA}))

	if want := []appointmentData{early, late}; !slices.Equal(list, want) {
		t.Fatalf("data = %+v, want %+v", list, want)
	}
}

func TestListForDoctor_ReturnsAnEmptyArrayForADoctorWithoutAppointments(t *testing.T) {
	h := newHarness(t, harnessOptions{})

	response := h.do(t, call{method: http.MethodGet, path: "/doctors/" + string(apptest.Doctor2) + "/appointments", token: tokenA})

	if got, want := response.Body.String(), `{"success":true,"data":[],"error":null}`; got != want {
		t.Fatalf("body = %s, want %s", got, want)
	}
}
