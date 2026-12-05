package application

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// Dependencies are the ports the service needs; the composition root (or a test) wires them.
type Dependencies struct {
	Repository AppointmentRepository
	Notifier   NotificationService
	Clock      Clock
	Logger     Logger
}

// CreateCommand is the input of Create. The tenant comes from the trusted tenant context, never the body.
type CreateCommand struct {
	TenantID    domain.TenantID
	DoctorID    domain.DoctorID
	PatientID   domain.PatientID
	ScheduledAt time.Time
}

// AppointmentService implements the appointment use cases.
type AppointmentService struct {
	deps Dependencies
}

// NewAppointmentService returns a service over the given ports.
func NewAppointmentService(deps Dependencies) *AppointmentService {
	return &AppointmentService{deps: deps}
}

// Create schedules, persists and then requests a confirmation.
func (s *AppointmentService) Create(ctx context.Context, cmd CreateCommand) (domain.Appointment, error) {
	appointment, err := domain.Schedule(domain.NewAppointment{
		ID:          domain.AppointmentID(uuid.NewString()),
		TenantID:    cmd.TenantID,
		DoctorID:    cmd.DoctorID,
		PatientID:   cmd.PatientID,
		ScheduledAt: cmd.ScheduledAt,
	}, s.deps.Clock.Now())
	if err != nil {
		return domain.Appointment{}, err
	}
	if err := s.deps.Repository.Create(ctx, appointment); err != nil {
		return domain.Appointment{}, err
	}
	s.notifyBestEffort(ctx, notificationConfirmation, appointment, s.deps.Notifier.RequestConfirmation)
	return appointment, nil
}

// Notification kinds as they appear in the log.
const (
	notificationConfirmation       = "confirmation"
	notificationCancellationNotice = "cancellation_notice"
)

// notifyBestEffort requests a notification after the change is committed. A failure never undoes or
// fails the use case; it is logged (BR9, ADR-0005).
func (s *AppointmentService) notifyBestEffort(
	ctx context.Context,
	kind string,
	appointment domain.Appointment,
	request func(context.Context, domain.Appointment) error,
) {
	if err := request(ctx, appointment); err != nil {
		s.deps.Logger.ErrorContext(ctx, "appointment "+kind+" request failed",
			"notification", kind,
			"appointment_id", appointment.ID(),
			"tenant_id", appointment.TenantID(),
			"error", err,
		)
	}
}

// GetByID returns the tenant's appointment in any status, or domain.ErrAppointmentNotFound.
func (s *AppointmentService) GetByID(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (domain.Appointment, error) {
	appointment, found, err := s.deps.Repository.FindByID(ctx, tenantID, id)
	if err != nil {
		return domain.Appointment{}, err
	}
	if !found {
		return domain.Appointment{}, domain.ErrAppointmentNotFound
	}
	return appointment, nil
}

// ListScheduledForDoctor returns the tenant's scheduled appointments for the doctor, ascending.
func (s *AppointmentService) ListScheduledForDoctor(ctx context.Context, tenantID domain.TenantID, doctorID domain.DoctorID) ([]domain.Appointment, error) {
	return s.deps.Repository.ListScheduledForDoctor(ctx, tenantID, doctorID)
}

// Cancel cancels the tenant's appointment. The repository does the compare-and-set; only the call that
// performed the transition requests a cancellation notice (ADR-0004).
func (s *AppointmentService) Cancel(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (domain.Appointment, error) {
	outcome, err := s.deps.Repository.CancelIfScheduled(ctx, tenantID, id)
	if err != nil {
		return domain.Appointment{}, err
	}
	switch outcome.Kind {
	case CancelOutcomeCancelled:
		s.notifyBestEffort(ctx, notificationCancellationNotice, outcome.Appointment, s.deps.Notifier.RequestCancellationNotice)
		return outcome.Appointment, nil
	case CancelOutcomeAlreadyCancelled:
		return outcome.Appointment, nil
	case CancelOutcomeNotCancellable:
		return domain.Appointment{}, &domain.InvalidStateTransitionError{From: outcome.Appointment.Status(), To: domain.StatusCancelled}
	case CancelOutcomeNotFound:
		return domain.Appointment{}, domain.ErrAppointmentNotFound
	default:
		return domain.Appointment{}, fmt.Errorf("%w: %d", errUnexpectedCancelOutcome, outcome.Kind)
	}
}

// errUnexpectedCancelOutcome means a repository adapter returned a kind this service does not know: a bug.
var errUnexpectedCancelOutcome = errors.New("unexpected cancel outcome kind")
