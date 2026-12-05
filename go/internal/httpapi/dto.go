package httpapi

import "github.com/andrecury/backend-testing-lab/go/internal/domain"

// timestampLayout always prints milliseconds and, in UTC, "Z" (behavioral-contract §2). Go's
// time.RFC3339 would drop the fraction and time.RFC3339Nano would trim its trailing zeros.
const timestampLayout = "2006-01-02T15:04:05.000Z07:00"

// appointmentDTO is the wire representation: snake_case, never tenant_id.
type appointmentDTO struct {
	ID          string `json:"id"`
	DoctorID    string `json:"doctor_id"`
	PatientID   string `json:"patient_id"`
	ScheduledAt string `json:"scheduled_at"`
	Status      string `json:"status"`
}

func toAppointmentDTO(appointment domain.Appointment) appointmentDTO {
	return appointmentDTO{
		ID:          string(appointment.ID()),
		DoctorID:    string(appointment.DoctorID()),
		PatientID:   string(appointment.PatientID()),
		ScheduledAt: appointment.ScheduledAt().UTC().Format(timestampLayout),
		Status:      string(appointment.Status()),
	}
}
