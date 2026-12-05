package domain

// Identifiers are distinct named types so that swapping a tenant id and an appointment id in a call
// is a compile error, not a code-review catch (architecture §3). Their UUID shape is validated at the
// HTTP boundary.
type (
	AppointmentID string
	TenantID      string
	DoctorID      string
	PatientID     string
)
