package apptest

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// NewRepository builds a clean repository for one contract test.
type NewRepository func(t *testing.T) application.AppointmentRepository

// RunRepositoryContract is one suite, many implementations (testing-strategy §4): it runs against the
// in-memory fake in the unit tests and against PostgreSQL in the integration tests. If they disagree,
// the fake is lying.
func RunRepositoryContract(t *testing.T, newRepository NewRepository) {
	t.Run("create and FindByID", func(t *testing.T) { runCreateAndFind(t, newRepository) })
	t.Run("unique active slot (tenant, doctor, instant)", func(t *testing.T) { runUniqueActiveSlot(t, newRepository) })
	t.Run("ListScheduledForDoctor", func(t *testing.T) { runListScheduled(t, newRepository) })
	t.Run("CancelIfScheduled (atomic compare-and-set)", func(t *testing.T) {
		runCancelIfScheduled(t, newRepository)
		runCancelScoping(t, newRepository)
	})
}

func runCreateAndFind(t *testing.T, newRepository NewRepository) {
	t.Run("returns a created appointment by id, field for field", func(t *testing.T) {
		ctx := context.Background()
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{})

		mustCreate(t, repository, appointment)

		found, ok, err := repository.FindByID(ctx, TenantA, appointment.ID())
		if err != nil || !ok {
			t.Fatalf("FindByID() = (found %v, err %v), want found", ok, err)
		}
		if found != appointment {
			t.Errorf("FindByID() = %+v, want %+v", found, appointment)
		}
	})

	t.Run("reports not found, without an error, for an unknown id", func(t *testing.T) {
		repository := newRepository(t)

		assertNotFound(t, repository, TenantA, NewID())
	})

	t.Run("reports not found for another tenant's appointment", func(t *testing.T) {
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{TenantID: TenantA})
		mustCreate(t, repository, appointment)

		assertNotFound(t, repository, TenantB, appointment.ID())
	})
}

func mustCreate(t *testing.T, repository application.AppointmentRepository, appointment domain.Appointment) {
	t.Helper()
	if err := repository.Create(context.Background(), appointment); err != nil {
		t.Fatalf("Create() error = %v", err)
	}
}

func assertNotFound(t *testing.T, repository application.AppointmentRepository, tenantID domain.TenantID, id domain.AppointmentID) {
	t.Helper()
	found, ok, err := repository.FindByID(context.Background(), tenantID, id)
	if err != nil || ok {
		t.Errorf("FindByID(%s, %s) = (%+v, found %v, err %v), want not found and no error", tenantID, id, found, ok, err)
	}
}

func runUniqueActiveSlot(t *testing.T, newRepository NewRepository) {
	t.Run("rejects a second active appointment for the same tenant, doctor and slot with ErrSlotUnavailable", func(t *testing.T) {
		repository := newRepository(t)
		mustCreate(t, repository, StoredAppointment(t, Overrides{}))

		err := repository.Create(context.Background(), StoredAppointment(t, Overrides{}))

		if !errors.Is(err, domain.ErrSlotUnavailable) {
			t.Fatalf("Create() error = %v, want ErrSlotUnavailable", err)
		}
	})

	t.Run("allows the same doctor and slot for a different tenant", func(t *testing.T) {
		repository := newRepository(t)
		mustCreate(t, repository, StoredAppointment(t, Overrides{TenantID: TenantA}))

		mustCreate(t, repository, StoredAppointment(t, Overrides{TenantID: TenantB}))
	})

	t.Run("allows the same slot for a different doctor in the same tenant", func(t *testing.T) {
		repository := newRepository(t)
		mustCreate(t, repository, StoredAppointment(t, Overrides{}))

		mustCreate(t, repository, StoredAppointment(t, Overrides{DoctorID: Doctor2}))
	})

	t.Run("rejects a duplicate id in a free slot with an error that is NOT ErrSlotUnavailable", func(t *testing.T) {
		repository := newRepository(t)
		first := StoredAppointment(t, Overrides{})
		mustCreate(t, repository, first)

		err := repository.Create(context.Background(), StoredAppointment(t, Overrides{ID: first.ID(), ScheduledAt: Slot1400.Add(time.Hour)}))

		if err == nil || errors.Is(err, domain.ErrSlotUnavailable) {
			t.Fatalf("Create() error = %v, want a non-nil error that is not ErrSlotUnavailable", err)
		}
	})

	t.Run("never counts a cancelled or completed row as occupying a slot", func(t *testing.T) {
		repository := newRepository(t)
		mustCreate(t, repository, StoredAppointment(t, Overrides{}))

		mustCreate(t, repository, StoredAppointment(t, Overrides{Status: domain.StatusCancelled}))
		mustCreate(t, repository, StoredAppointment(t, Overrides{Status: domain.StatusCompleted}))
	})
}

func runListScheduled(t *testing.T, newRepository NewRepository) {
	t.Run("returns only the tenant's scheduled appointments for that doctor, ascending by instant", func(t *testing.T) {
		repository := newRepository(t)
		at := func(hour, minute int) time.Time {
			return time.Date(2030, time.January, 15, hour, minute, 0, 0, time.UTC)
		}
		late := StoredAppointment(t, Overrides{ScheduledAt: at(16, 0)})
		early := StoredAppointment(t, Overrides{ScheduledAt: at(9, 0)})
		middle := StoredAppointment(t, Overrides{ScheduledAt: at(11, 30)})
		noise := []domain.Appointment{
			StoredAppointment(t, Overrides{ScheduledAt: at(10, 0), Status: domain.StatusCancelled}),
			StoredAppointment(t, Overrides{ScheduledAt: at(10, 15), Status: domain.StatusCompleted}),
			StoredAppointment(t, Overrides{ScheduledAt: at(10, 30), DoctorID: Doctor2}),
			StoredAppointment(t, Overrides{ScheduledAt: at(10, 45), TenantID: TenantB}),
		}
		for _, appointment := range append(append([]domain.Appointment{late}, noise...), early, middle) {
			mustCreate(t, repository, appointment)
		}

		listed, err := repository.ListScheduledForDoctor(context.Background(), TenantA, Doctor1)

		if err != nil {
			t.Fatalf("ListScheduledForDoctor() error = %v", err)
		}
		assertIDs(t, listed, early.ID(), middle.ID(), late.ID())
	})

	t.Run("returns an empty, non-nil list for a doctor with no appointments", func(t *testing.T) {
		repository := newRepository(t)

		listed, err := repository.ListScheduledForDoctor(context.Background(), TenantA, Doctor2)

		if err != nil || listed == nil || len(listed) != 0 {
			t.Fatalf("ListScheduledForDoctor() = (%v, %v), want an empty non-nil slice", listed, err)
		}
	})
}

func assertIDs(t *testing.T, got []domain.Appointment, want ...domain.AppointmentID) {
	t.Helper()
	gotIDs := make([]domain.AppointmentID, 0, len(got))
	for _, appointment := range got {
		gotIDs = append(gotIDs, appointment.ID())
	}
	if !slices.Equal(gotIDs, want) {
		t.Errorf("ids = %v, want %v", gotIDs, want)
	}
}

// runCancelIfScheduled: the three outcomes of a cancel on an existing appointment of the tenant.
func runCancelIfScheduled(t *testing.T, newRepository NewRepository) {
	t.Run("cancels a scheduled appointment and reports CancelOutcomeCancelled", func(t *testing.T) {
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{})
		mustCreate(t, repository, appointment)

		outcome := mustCancel(t, repository, TenantA, appointment.ID())

		if outcome.Kind != application.CancelOutcomeCancelled || outcome.Appointment.Status() != domain.StatusCancelled {
			t.Errorf("outcome = (kind %d, status %q), want (CancelOutcomeCancelled, cancelled)", outcome.Kind, outcome.Appointment.Status())
		}
		assertStatus(t, repository, TenantA, appointment.ID(), domain.StatusCancelled)
	})

	t.Run("reports CancelOutcomeAlreadyCancelled on a repeated cancel", func(t *testing.T) {
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{})
		mustCreate(t, repository, appointment)
		mustCancel(t, repository, TenantA, appointment.ID())

		outcome := mustCancel(t, repository, TenantA, appointment.ID())

		if outcome.Kind != application.CancelOutcomeAlreadyCancelled || outcome.Appointment.Status() != domain.StatusCancelled {
			t.Errorf("outcome = (kind %d, status %q), want (CancelOutcomeAlreadyCancelled, cancelled)", outcome.Kind, outcome.Appointment.Status())
		}
	})

	t.Run("reports CancelOutcomeNotCancellable for a completed appointment and leaves it unchanged", func(t *testing.T) {
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{Status: domain.StatusCompleted})
		mustCreate(t, repository, appointment)

		outcome := mustCancel(t, repository, TenantA, appointment.ID())

		if outcome.Kind != application.CancelOutcomeNotCancellable || outcome.Appointment != appointment {
			t.Errorf("outcome = %+v, want CancelOutcomeNotCancellable with the completed appointment", outcome)
		}
		assertStatus(t, repository, TenantA, appointment.ID(), domain.StatusCompleted)
	})
}

// runCancelScoping: ids that are unknown or another tenant's, and what a cancel frees.
func runCancelScoping(t *testing.T, newRepository NewRepository) {
	t.Run("reports CancelOutcomeNotFound for an unknown id", func(t *testing.T) {
		repository := newRepository(t)

		outcome := mustCancel(t, repository, TenantA, NewID())

		if outcome != (application.CancelOutcome{Kind: application.CancelOutcomeNotFound}) {
			t.Errorf("outcome = %+v, want CancelOutcomeNotFound with a zero appointment", outcome)
		}
	})

	t.Run("reports CancelOutcomeNotFound for another tenant's appointment and leaves it unchanged", func(t *testing.T) {
		repository := newRepository(t)
		appointment := StoredAppointment(t, Overrides{TenantID: TenantA})
		mustCreate(t, repository, appointment)

		outcome := mustCancel(t, repository, TenantB, appointment.ID())

		if outcome != (application.CancelOutcome{Kind: application.CancelOutcomeNotFound}) {
			t.Errorf("outcome = %+v, want CancelOutcomeNotFound with a zero appointment", outcome)
		}
		if found, _, _ := repository.FindByID(context.Background(), TenantA, appointment.ID()); found != appointment {
			t.Errorf("tenant A's appointment changed: %+v, want %+v", found, appointment)
		}
	})

	t.Run("releases the slot: it can be booked again with a new id, and both rows remain", func(t *testing.T) {
		repository := newRepository(t)
		original := StoredAppointment(t, Overrides{})
		mustCreate(t, repository, original)
		mustCancel(t, repository, TenantA, original.ID())

		rebooked := StoredAppointment(t, Overrides{})
		mustCreate(t, repository, rebooked)

		assertStatus(t, repository, TenantA, original.ID(), domain.StatusCancelled)
		assertStatus(t, repository, TenantA, rebooked.ID(), domain.StatusScheduled)
		listed, err := repository.ListScheduledForDoctor(context.Background(), TenantA, Doctor1)
		if err != nil {
			t.Fatalf("ListScheduledForDoctor() error = %v", err)
		}
		assertIDs(t, listed, rebooked.ID())
	})
}

func mustCancel(t *testing.T, repository application.AppointmentRepository, tenantID domain.TenantID, id domain.AppointmentID) application.CancelOutcome {
	t.Helper()
	outcome, err := repository.CancelIfScheduled(context.Background(), tenantID, id)
	if err != nil {
		t.Fatalf("CancelIfScheduled() error = %v", err)
	}
	return outcome
}

func assertStatus(t *testing.T, repository application.AppointmentRepository, tenantID domain.TenantID, id domain.AppointmentID, want domain.Status) {
	t.Helper()
	found, ok, err := repository.FindByID(context.Background(), tenantID, id)
	if err != nil || !ok || found.Status() != want {
		t.Errorf("FindByID(%s) = (status %q, found %v, err %v), want status %q", id, found.Status(), ok, err, want)
	}
}
