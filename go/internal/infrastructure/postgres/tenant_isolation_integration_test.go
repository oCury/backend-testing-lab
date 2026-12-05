//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

// BR7 at the repository: tenant B reading, listing or cancelling tenant A's appointment sees nothing,
// and tenant A's row is byte-identical afterwards.
func TestTenantIsolation_RepositoryRefusesCrossTenantAccess(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	repository := postgres.NewRepository(pool)
	appointment := apptest.StoredAppointment(t, apptest.Overrides{TenantID: apptest.TenantA})
	if err := repository.Create(ctx, appointment); err != nil {
		t.Fatal(err)
	}
	before := rowAsJSON(t, pool, appointment.ID())

	_, found, findErr := repository.FindByID(ctx, apptest.TenantB, appointment.ID())
	listed, listErr := repository.ListScheduledForDoctor(ctx, apptest.TenantB, apptest.Doctor1)
	outcome, cancelErr := repository.CancelIfScheduled(ctx, apptest.TenantB, appointment.ID())

	if findErr != nil || found {
		t.Errorf("tenant B FindByID = (found %v, err %v), want not found", found, findErr)
	}
	if listErr != nil || len(listed) != 0 {
		t.Errorf("tenant B ListScheduledForDoctor = (%v, %v), want empty", listed, listErr)
	}
	if cancelErr != nil || outcome != (application.CancelOutcome{Kind: application.CancelOutcomeNotFound}) {
		t.Errorf("tenant B CancelIfScheduled = (%+v, %v), want CancelOutcomeNotFound", outcome, cancelErr)
	}
	if after := rowAsJSON(t, pool, appointment.ID()); after != before {
		t.Errorf("tenant A's row changed:\n before %s\n after  %s", before, after)
	}
}

// BR7 through the service: tenant B gets ErrAppointmentNotFound for get and cancel (the same answer as a
// random id), no notice is requested, and tenant A's row is byte-identical afterwards.
func TestTenantIsolation_ServiceAnswersCrossTenantAccessLikeAnUnknownID(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	h := newService(pool)
	created, err := h.service.Create(ctx, application.CreateCommand{
		TenantID: apptest.TenantA, DoctorID: apptest.Doctor1, PatientID: apptest.Patient1, ScheduledAt: apptest.Slot1400,
	})
	if err != nil {
		t.Fatal(err)
	}
	before := rowAsJSON(t, pool, created.ID())

	for name, id := range map[string]domain.AppointmentID{"tenant A's id": created.ID(), "a random id": apptest.NewID()} {
		if _, err := h.service.GetByID(ctx, apptest.TenantB, id); !errors.Is(err, domain.ErrAppointmentNotFound) {
			t.Errorf("GetByID(tenant B, %s) error = %v, want ErrAppointmentNotFound", name, err)
		}
		if _, err := h.service.Cancel(ctx, apptest.TenantB, id); !errors.Is(err, domain.ErrAppointmentNotFound) {
			t.Errorf("Cancel(tenant B, %s) error = %v, want ErrAppointmentNotFound", name, err)
		}
	}

	if after := rowAsJSON(t, pool, created.ID()); after != before {
		t.Errorf("tenant A's row changed:\n before %s\n after  %s", before, after)
	}
	if notices := h.count(apptest.KindCancellationNotice); notices != 0 {
		t.Errorf("cancellation notices = %d, want 0", notices)
	}
}
