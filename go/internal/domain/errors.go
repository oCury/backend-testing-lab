package domain

import "errors"

// Domain errors carry no HTTP status or wire code: the HTTP layer maps them in one table (ADR-0010).
// Callers check them with errors.Is.
var (
	ErrScheduledAtNotInFuture = errors.New("scheduled_at must be later than now")
	ErrScheduledAtNotAligned  = errors.New("scheduled_at is not aligned to the slot grid")
	ErrUnknownStatus          = errors.New("unknown appointment status")
	// ErrSlotUnavailable is returned by repositories only for the unique_active_appointment violation (ADR-0002, ADR-0010).
	ErrSlotUnavailable = errors.New("the doctor already has an active appointment in this slot")
	// ErrAppointmentNotFound is also returned for another tenant's appointment: the two cases are indistinguishable by design (BR7).
	ErrAppointmentNotFound = errors.New("appointment not found")
)

// ErrInvalidStateTransition matches any *InvalidStateTransitionError with errors.Is.
var ErrInvalidStateTransition = errors.New("invalid state transition")

// InvalidStateTransitionError says which transition was refused; read it with errors.As.
type InvalidStateTransitionError struct {
	From Status
	To   Status
}

func (e *InvalidStateTransitionError) Error() string {
	return "cannot transition an appointment from " + string(e.From) + " to " + string(e.To)
}

// Is lets errors.Is(err, ErrInvalidStateTransition) match every concrete transition error.
func (e *InvalidStateTransitionError) Is(target error) bool {
	return target == ErrInvalidStateTransition
}
