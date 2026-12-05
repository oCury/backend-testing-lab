//go:build integration

package server_test

import (
	"net/http"
	"slices"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

type storedRow struct{ id, tenantID, status string }

func (e *e2eServer) storedRows(t *testing.T) []storedRow {
	t.Helper()
	rows, err := e.pool.Query(t.Context(), "SELECT id::text, tenant_id::text, status FROM appointments ORDER BY scheduled_at, status DESC")
	if err != nil {
		t.Fatalf("query: %v", err)
	}
	defer rows.Close()
	var all []storedRow
	for rows.Next() {
		var row storedRow
		if err := rows.Scan(&row.id, &row.tenantID, &row.status); err != nil {
			t.Fatalf("scan: %v", err)
		}
		all = append(all, row)
	}
	return all
}

// FR09 / spec §8.3: create, read, list, cancel (twice) and rebook through HTTP against PostgreSQL 16.
func TestE2E_Workflow_CreatesReadsListsCancelsAndRebooks(t *testing.T) {
	e := newE2E(t)
	asA := request{token: tokenA}
	book := func(scheduledAt string) response {
		return e.call(t, http.MethodPost, "/appointments", request{token: tokenA, json: slot(scheduledAt)})
	}

	created := book("2030-01-15T15:00:00+01:00")
	appointment := decode[appointmentData](t, created).Data
	want := appointmentData{ID: appointment.ID, DoctorID: string(apptest.Doctor1), PatientID: string(apptest.Patient1), ScheduledAt: "2030-01-15T14:00:00.000Z", Status: "scheduled"}
	if created.status != http.StatusCreated || appointment != want {
		t.Fatalf("create = %d %s, want 201 %+v", created.status, created.body, want)
	}
	if rows := e.storedRows(t); !slices.Equal(rows, []storedRow{{appointment.ID, string(apptest.TenantA), "scheduled"}}) {
		t.Fatalf("rows = %+v", rows)
	}

	read := e.call(t, http.MethodGet, "/appointments/"+appointment.ID, asA)
	if read.status != http.StatusOK || decode[appointmentData](t, read).Data != appointment {
		t.Fatalf("read = %d %s", read.status, read.body)
	}

	later := decode[appointmentData](t, book("2030-01-15T16:30:00Z")).Data
	listed := e.call(t, http.MethodGet, "/doctors/"+string(apptest.Doctor1)+"/appointments", asA)
	if got := decode[[]appointmentData](t, listed).Data; listed.status != http.StatusOK || !slices.Equal(got, []appointmentData{appointment, later}) {
		t.Fatalf("list = %d %s", listed.status, listed.body)
	}

	cancelled := e.call(t, http.MethodPost, "/appointments/"+appointment.ID+"/cancel", asA)
	again := e.call(t, http.MethodPost, "/appointments/"+appointment.ID+"/cancel", asA)
	wantCancelled := appointment
	wantCancelled.Status = "cancelled"
	if cancelled.status != http.StatusOK || again.status != http.StatusOK || decode[appointmentData](t, again).Data != wantCancelled {
		t.Fatalf("cancel = %d, again = %d %s", cancelled.status, again.status, again.body)
	}
	if got := decode[[]appointmentData](t, e.call(t, http.MethodGet, "/doctors/"+string(apptest.Doctor1)+"/appointments", asA)).Data; !slices.Equal(got, []appointmentData{later}) {
		t.Fatalf("list after cancel = %+v, want only %+v", got, later)
	}

	rebooked := book("2030-01-15T14:00:00Z")
	rebookedID := decode[appointmentData](t, rebooked).Data.ID
	if rebooked.status != http.StatusCreated || rebookedID == appointment.ID {
		t.Fatalf("rebook = %d %s, want 201 with a new id", rebooked.status, rebooked.body)
	}
	wantRows := []storedRow{
		{rebookedID, string(apptest.TenantA), "scheduled"},
		{appointment.ID, string(apptest.TenantA), "cancelled"},
		{later.ID, string(apptest.TenantA), "scheduled"},
	}
	if rows := e.storedRows(t); !slices.Equal(rows, wantRows) {
		t.Fatalf("rows = %+v, want %+v", rows, wantRows)
	}
	if got, want := e.notified(apptest.KindConfirmation), []string{appointment.ID, later.ID, rebookedID}; !slices.Equal(got, want) {
		t.Fatalf("confirmations = %v, want %v", got, want)
	}
	if got := e.notified(apptest.KindCancellationNotice); !slices.Equal(got, []string{appointment.ID}) {
		t.Fatalf("cancellation notices = %v, want exactly one for %s", got, appointment.ID)
	}
}
