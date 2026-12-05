package domain

// CancelResult is the outcome of a cancel transition.
type CancelResult struct {
	Appointment Appointment
	// Transitioned is true only when this call moved the appointment from scheduled to cancelled (ADR-0004).
	Transitioned bool
}

// Cancel applies the cancel transition table (ADR-0004) and returns the resulting value; the receiver
// is never changed. Statuses only move forward, so completed (and anything else) cannot be cancelled.
func (a Appointment) Cancel() (CancelResult, error) {
	switch a.status {
	case StatusScheduled:
		return CancelResult{Appointment: a.withStatus(StatusCancelled), Transitioned: true}, nil
	case StatusCancelled:
		return CancelResult{Appointment: a, Transitioned: false}, nil
	default:
		return CancelResult{}, &InvalidStateTransitionError{From: a.status, To: StatusCancelled}
	}
}

// withStatus returns a copy: a is a value receiver, so assigning to its field never touches the caller's value.
func (a Appointment) withStatus(status Status) Appointment {
	a.status = status
	return a
}
