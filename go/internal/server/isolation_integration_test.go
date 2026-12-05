//go:build integration

package server_test

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

const randomID = "99999999-9999-4999-8999-999999999999"

func (e *e2eServer) bookForTenantA(t *testing.T) (id string, before []string) {
	t.Helper()
	created := e.call(t, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")})
	return decode[appointmentData](t, created).Data.ID, e.rowsAsJSON(t)
}

// BR7 at the public boundary: tenant B's view of A's data is exactly what it sees for an id that does
// not exist, and nothing B does changes A's row.
func TestE2E_TenantIsolation_GetAndCancelOfAnotherTenantsIDAreByteIdenticalToARandomIDs404(t *testing.T) {
	e := newE2E(t)
	id, before := e.bookForTenantA(t)
	asB := request{token: tokenB}

	getOfA := e.call(t, http.MethodGet, "/appointments/"+id, asB)
	getOfRandom := e.call(t, http.MethodGet, "/appointments/"+randomID, asB)
	cancelOfA := e.call(t, http.MethodPost, "/appointments/"+id+"/cancel", asB)
	cancelOfRandom := e.call(t, http.MethodPost, "/appointments/"+randomID+"/cancel", asB)

	expectError(t, getOfA, http.StatusNotFound, "APPOINTMENT_NOT_FOUND")
	for _, other := range []response{getOfRandom, cancelOfA, cancelOfRandom} {
		if other.status != http.StatusNotFound || other.body != getOfA.body {
			t.Fatalf("response = %d %s, want 404 byte-identical to %s", other.status, other.body, getOfA.body)
		}
	}
	if after := e.rowsAsJSON(t); !slices.Equal(after, before) {
		t.Fatalf("A's row changed:\n%v\n%v", before, after)
	}
	if notices := e.notified(apptest.KindCancellationNotice); len(notices) != 0 {
		t.Fatalf("cancellation notices = %v, want none", notices)
	}
}

func TestE2E_TenantIsolation_AnotherTenantsListForTheSameDoctorIsEmpty(t *testing.T) {
	e := newE2E(t)
	id, _ := e.bookForTenantA(t)
	path := "/doctors/" + string(apptest.Doctor1) + "/appointments"

	listOfB := e.call(t, http.MethodGet, path, request{token: tokenB})
	listOfA := e.call(t, http.MethodGet, path, request{token: tokenA})

	if listOfB.body != `{"success":true,"data":[],"error":null}` {
		t.Fatalf("B's list = %s, want an empty list", listOfB.body)
	}
	if got := decode[[]appointmentData](t, listOfA).Data; len(got) != 1 || got[0].ID != id {
		t.Fatalf("A's list = %+v, want only %s", got, id)
	}
}

// BR4: B can book the doctor and slot that A holds; both rows are active, each in its own tenant.
func TestE2E_TenantIsolation_AnotherTenantCanBookTheSameDoctorAndSlot(t *testing.T) {
	e := newE2E(t)
	idOfA, _ := e.bookForTenantA(t)

	bookedByB := e.call(t, http.MethodPost, "/appointments", request{token: tokenB, json: slot("2030-01-15T14:00:00Z")})

	idOfB := decode[appointmentData](t, bookedByB).Data.ID
	if bookedByB.status != http.StatusCreated || strings.Contains(bookedByB.body, string(apptest.TenantB)) {
		t.Fatalf("B's booking = %d %s, want 201 without tenant_id", bookedByB.status, bookedByB.body)
	}
	rows := e.storedRows(t)
	slices.SortFunc(rows, func(a, b storedRow) int { return strings.Compare(a.tenantID, b.tenantID) })
	want := []storedRow{{idOfA, string(apptest.TenantA), "scheduled"}, {idOfB, string(apptest.TenantB), "scheduled"}}
	if !slices.Equal(rows, want) {
		t.Fatalf("rows = %+v, want %+v", rows, want)
	}
}
