// Opaque identifiers are UUID strings. Aliases document intent at call sites; validation of the
// UUID format happens at the HTTP boundary, not in the domain.
export type TenantId = string;
export type AppointmentId = string;
export type DoctorId = string;
export type PatientId = string;
