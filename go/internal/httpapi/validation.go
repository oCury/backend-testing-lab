package httpapi

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// uuidPattern: 8-4-4-4-12 hexadecimal digits, any case, any version (behavioral-contract §2). Braces,
// urn:uuid: prefixes and unhyphenated forms are rejected.
var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// parseUUID returns the lower-case form of a well-formed UUID, so what is echoed back equals what
// PostgreSQL returns later. Ids are validated before any query: PostgreSQL would answer a non-UUID with
// 22P02, which would surface as a 500.
func parseUUID(text string) (string, bool) {
	if !uuidPattern.MatchString(text) {
		return "", false
	}
	return strings.ToLower(text), true
}

func validationFailed(message string) *apiError {
	return &apiError{http.StatusBadRequest, "VALIDATION_FAILED", message}
}

// createFields are exactly the fields a create body must have: no more, no fewer.
var createFields = []string{"doctor_id", "patient_id", "scheduled_at"}

// validCreate is a create body that passed the schema.
type validCreate struct {
	doctorID    domain.DoctorID
	patientID   domain.PatientID
	scheduledAt time.Time
}

// validateCreate checks the schema of a create body. Field names match exactly (encoding/json's struct
// decoding would also accept "DOCTOR_ID"), unknown fields such as tenant_id are rejected (ADR-0003), and
// every value must be a string.
func validateCreate(raw json.RawMessage) (validCreate, *apiError) {
	values, problem := exactStringFields(raw)
	if problem != nil {
		return validCreate{}, problem
	}
	doctorID, okDoctor := parseUUID(values["doctor_id"])
	patientID, okPatient := parseUUID(values["patient_id"])
	if !okDoctor || !okPatient {
		return validCreate{}, validationFailed("doctor_id and patient_id must be UUIDs (8-4-4-4-12 hexadecimal digits)")
	}
	scheduledAt, ok := ParseRFC3339(values["scheduled_at"])
	if !ok {
		return validCreate{}, validationFailed("scheduled_at must be an RFC 3339 date-time with an offset and at most 3 fractional digits")
	}
	return validCreate{domain.DoctorID(doctorID), domain.PatientID(patientID), scheduledAt}, nil
}

func exactStringFields(raw json.RawMessage) (map[string]string, *apiError) {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(raw, &object); err != nil || len(object) != len(createFields) {
		return nil, validationFailed("the body must be an object with exactly doctor_id, patient_id and scheduled_at")
	}
	values := make(map[string]string, len(createFields))
	for _, name := range createFields {
		var value *string
		field, present := object[name]
		if !present || json.Unmarshal(field, &value) != nil || value == nil {
			return nil, validationFailed(name + " is required and must be a string")
		}
		values[name] = *value
	}
	return values, nil
}
