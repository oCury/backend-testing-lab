// Package apptest holds test doubles, fixtures and the repository contract suite shared by the unit
// tests (in-memory fake) and the integration tests (PostgreSQL). It is imported only from _test files.
package apptest

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

const (
	TenantA  domain.TenantID  = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	TenantB  domain.TenantID  = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	Doctor1  domain.DoctorID  = "11111111-1111-4111-8111-111111111111"
	Doctor2  domain.DoctorID  = "44444444-4444-4444-8444-444444444444"
	Patient1 domain.PatientID = "22222222-2222-4222-8222-222222222222"
)

// Slot1400 is 2030-01-15T14:00:00Z, the default slot of the fixtures.
var Slot1400 = time.Date(2030, time.January, 15, 14, 0, 0, 0, time.UTC)

// Overrides changes the defaults of StoredAppointment; zero fields keep the default.
type Overrides struct {
	ID          domain.AppointmentID
	TenantID    domain.TenantID
	DoctorID    domain.DoctorID
	ScheduledAt time.Time
	Status      domain.Status
}

// StoredAppointment is a repository-level fixture: it bypasses the creation rules on purpose, because
// storage does not re-check them (completed and cancelled rows are inserted directly).
func StoredAppointment(t testing.TB, overrides Overrides) domain.Appointment {
	t.Helper()
	appointment, err := domain.Restore(domain.Props{
		ID:          orDefault(overrides.ID, domain.AppointmentID(uuid.NewString())),
		TenantID:    orDefault(overrides.TenantID, TenantA),
		DoctorID:    orDefault(overrides.DoctorID, Doctor1),
		PatientID:   Patient1,
		ScheduledAt: orDefaultTime(overrides.ScheduledAt, Slot1400),
		Status:      orDefault(overrides.Status, domain.StatusScheduled),
	})
	if err != nil {
		t.Fatalf("StoredAppointment: %v", err)
	}
	return appointment
}

// NewID returns a fresh random appointment id.
func NewID() domain.AppointmentID {
	return domain.AppointmentID(uuid.NewString())
}

func orDefault[T comparable](value, fallback T) T {
	var zero T
	if value == zero {
		return fallback
	}
	return value
}

func orDefaultTime(value, fallback time.Time) time.Time {
	if value.IsZero() {
		return fallback
	}
	return value
}
