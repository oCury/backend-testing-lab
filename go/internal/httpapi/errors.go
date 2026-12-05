package httpapi

import (
	"errors"
	"net/http"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// apiError is a status, a stable code and fixed human-readable text (behavioral-contract §5).
type apiError struct {
	status  int
	code    string
	message string
}

var (
	errUnauthenticated = apiError{http.StatusUnauthorized, "UNAUTHENTICATED", "a valid bearer token is required"}
	errInternal        = apiError{http.StatusInternalServerError, "INTERNAL_ERROR", "an unexpected error occurred"}
)

// domainErrorTable is the ONE table from domain errors to status + code (ADR-0010). Messages are fixed
// text: a response must not vary with anything the caller cannot already see (BR7).
var domainErrorTable = []struct {
	target error
	apiError
}{
	{domain.ErrScheduledAtNotInFuture, apiError{http.StatusBadRequest, "SCHEDULED_AT_NOT_IN_FUTURE", "scheduled_at must be later than the current time"}},
	{domain.ErrScheduledAtNotAligned, apiError{http.StatusBadRequest, "SCHEDULED_AT_NOT_ALIGNED", "scheduled_at must be on the 15-minute slot grid (minutes 00, 15, 30 or 45, zero seconds)"}},
	{domain.ErrSlotUnavailable, apiError{http.StatusConflict, "SLOT_UNAVAILABLE", "the doctor already has an active appointment in this slot"}},
	{domain.ErrAppointmentNotFound, apiError{http.StatusNotFound, "APPOINTMENT_NOT_FOUND", "appointment not found"}},
	{domain.ErrInvalidStateTransition, apiError{http.StatusConflict, "INVALID_STATE_TRANSITION", "only a scheduled appointment can be cancelled"}},
}

// mapError looks err up in the table; known is false for anything unexpected (answered as errInternal).
func mapError(err error) (mapped apiError, known bool) {
	for _, entry := range domainErrorTable {
		if errors.Is(err, entry.target) {
			return entry.apiError, true
		}
	}
	return errInternal, false
}

func writeFailure(w http.ResponseWriter, e apiError) {
	writeJSON(w, e.status, failureEnvelope{Error: errorBody{Code: e.code, Message: e.message}})
}
