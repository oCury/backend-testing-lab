package apptest

import (
	"context"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// FailingRepository fails every call with Err, like a repository whose database is down.
type FailingRepository struct {
	Err error
}

func (r FailingRepository) Create(context.Context, domain.Appointment) error { return r.Err }

func (r FailingRepository) FindByID(context.Context, domain.TenantID, domain.AppointmentID) (domain.Appointment, bool, error) {
	return domain.Appointment{}, false, r.Err
}

func (r FailingRepository) ListScheduledForDoctor(context.Context, domain.TenantID, domain.DoctorID) ([]domain.Appointment, error) {
	return nil, r.Err
}

func (r FailingRepository) CancelIfScheduled(context.Context, domain.TenantID, domain.AppointmentID) (application.CancelOutcome, error) {
	return application.CancelOutcome{}, r.Err
}
