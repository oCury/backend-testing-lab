package domain

import (
	"fmt"
	"time"
)

// NewAppointment is the input to Schedule.
type NewAppointment struct {
	ID          AppointmentID
	TenantID    TenantID
	DoctorID    DoctorID
	PatientID   PatientID
	ScheduledAt time.Time
}

// Props are the fields of an appointment that already exists (e.g. loaded from storage).
type Props struct {
	ID          AppointmentID
	TenantID    TenantID
	DoctorID    DoctorID
	PatientID   PatientID
	ScheduledAt time.Time
	Status      Status
}

// Appointment is an immutable value: its fields are unexported and every transition returns a new
// value. The instant is kept in UTC, so two appointments with the same fields compare equal with ==.
type Appointment struct {
	id          AppointmentID
	tenantID    TenantID
	doctorID    DoctorID
	patientID   PatientID
	scheduledAt time.Time
	status      Status
}

// Schedule creates a new appointment, enforcing the creation rules against the injected now: the
// instant must be strictly later than now (BR2), then on the slot grid (D1). The order matters:
// contract §5 reports the future rule first.
func Schedule(input NewAppointment, now time.Time) (Appointment, error) {
	if !input.ScheduledAt.After(now) {
		return Appointment{}, ErrScheduledAtNotInFuture
	}
	if !IsAlignedToSlotGrid(input.ScheduledAt) {
		return Appointment{}, ErrScheduledAtNotAligned
	}
	return fromProps(Props{
		ID:          input.ID,
		TenantID:    input.TenantID,
		DoctorID:    input.DoctorID,
		PatientID:   input.PatientID,
		ScheduledAt: input.ScheduledAt,
		Status:      StatusScheduled,
	}), nil
}

// Restore rehydrates an existing appointment. It does not re-check the creation rules (a stored
// appointment may be in the past), but it refuses a status the domain does not know.
func Restore(props Props) (Appointment, error) {
	if !props.Status.IsKnown() {
		return Appointment{}, fmt.Errorf("%w: %q", ErrUnknownStatus, props.Status)
	}
	return fromProps(props), nil
}

func fromProps(props Props) Appointment {
	return Appointment{
		id:          props.ID,
		tenantID:    props.TenantID,
		doctorID:    props.DoctorID,
		patientID:   props.PatientID,
		scheduledAt: props.ScheduledAt.UTC(),
		status:      props.Status,
	}
}

func (a Appointment) ID() AppointmentID      { return a.id }
func (a Appointment) TenantID() TenantID     { return a.tenantID }
func (a Appointment) DoctorID() DoctorID     { return a.doctorID }
func (a Appointment) PatientID() PatientID   { return a.patientID }
func (a Appointment) ScheduledAt() time.Time { return a.scheduledAt }
func (a Appointment) Status() Status         { return a.status }
