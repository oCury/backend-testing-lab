// Package application holds the use cases and the ports they depend on. It imports the domain and the
// standard library only: no HTTP, no SQL driver (architecture §2).
package application

import (
	"context"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// AppointmentRepository stores appointments. Every method that reads or changes a row takes the tenant
// explicitly, so forgetting tenant scoping is a compile error (ADR-0003).
type AppointmentRepository interface {
	// Create stores a new appointment. It returns domain.ErrSlotUnavailable when the tenant's doctor
	// already has an active appointment at that instant, and only then.
	Create(ctx context.Context, appointment domain.Appointment) error
	// FindByID returns found == false (and a nil error) for an unknown id and for another tenant's id.
	FindByID(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (appointment domain.Appointment, found bool, err error)
	// ListScheduledForDoctor returns the tenant's scheduled appointments for the doctor, ascending by instant.
	ListScheduledForDoctor(ctx context.Context, tenantID domain.TenantID, doctorID domain.DoctorID) ([]domain.Appointment, error)
	// CancelIfScheduled is an atomic compare-and-set from scheduled to cancelled (ADR-0004).
	CancelIfScheduled(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (CancelOutcome, error)
}

// CancelOutcomeKind says what CancelIfScheduled did. The zero value is deliberately not a valid kind.
type CancelOutcomeKind int

const (
	// CancelOutcomeCancelled: this call performed the transition.
	CancelOutcomeCancelled CancelOutcomeKind = iota + 1
	// CancelOutcomeAlreadyCancelled: an idempotent repeat.
	CancelOutcomeAlreadyCancelled
	// CancelOutcomeNotCancellable: the appointment is completed.
	CancelOutcomeNotCancellable
	// CancelOutcomeNotFound: missing, or another tenant's (indistinguishable by design).
	CancelOutcomeNotFound
)

// CancelOutcome is the result of CancelIfScheduled. Appointment is the zero value for CancelOutcomeNotFound.
type CancelOutcome struct {
	Kind        CancelOutcomeKind
	Appointment domain.Appointment
}

// NotificationService requests notifications. Requests are best-effort (ADR-0005).
type NotificationService interface {
	RequestConfirmation(ctx context.Context, appointment domain.Appointment) error
	RequestCancellationNotice(ctx context.Context, appointment domain.Appointment) error
}

// Clock is the only source of "now" for the use cases.
type Clock interface {
	Now() time.Time
}

// Logger is the one log call the application makes (BR9). *slog.Logger satisfies it as is.
type Logger interface {
	ErrorContext(ctx context.Context, msg string, args ...any)
}
