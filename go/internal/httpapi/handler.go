// Package httpapi is the net/http boundary of the appointment API (behavioral-contract §3–§5): routing,
// authentication, request parsing and validation, the response envelope and the one error table.
package httpapi

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// Dependencies are what the handler needs; the composition root (or a test) wires them.
type Dependencies struct {
	Service *application.AppointmentService
	Auth    Authenticator
	Logger  application.Logger
}

type api struct {
	deps Dependencies
}

// tenantHandler is a route handler that runs only once the tenant is known.
type tenantHandler func(w http.ResponseWriter, r *http.Request, tenantID domain.TenantID)

// NewHandler returns the HTTP handler of the API. Every route authenticates first (contract §5 order:
// authentication → JSON → schema → domain → persistence).
func NewHandler(deps Dependencies) http.Handler {
	a := api{deps: deps}
	mux := http.NewServeMux()
	mux.Handle("POST /appointments", a.authenticated(a.create))
	mux.Handle("GET /appointments/{id}", a.authenticated(a.getByID))
	mux.Handle("GET /doctors/{id}/appointments", a.authenticated(a.listForDoctor))
	mux.Handle("POST /appointments/{id}/cancel", a.authenticated(a.cancel))
	return a.recoverPanics(mux)
}

// recoverPanics turns a panic (a bug) into 500 INTERNAL_ERROR in the envelope, logged with the request,
// instead of net/http's dropped connection. http.ErrAbortHandler keeps its meaning.
func (a api) recoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			recovered := recover()
			if recovered == nil {
				return
			}
			if recovered == http.ErrAbortHandler { //nolint:errorlint // a sentinel value, compared like net/http does
				panic(recovered)
			}
			a.fail(w, r, fmt.Errorf("%w: %v", errPanic, recovered))
		}()
		next.ServeHTTP(w, r)
	})
}

var errPanic = errors.New("panic while handling a request")

func (a api) authenticated(next tenantHandler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tenantID, ok := a.deps.Auth.ResolveTenant(r.Header.Get("Authorization"))
		if !ok {
			writeFailure(w, errUnauthenticated)
			return
		}
		next(w, r, tenantID)
	})
}

func (a api) create(w http.ResponseWriter, r *http.Request, tenantID domain.TenantID) {
	raw, problem := readJSONBody(w, r)
	if problem != nil {
		writeFailure(w, *problem)
		return
	}
	body, problem := validateCreate(raw)
	if problem != nil {
		writeFailure(w, *problem)
		return
	}
	appointment, err := a.deps.Service.Create(r.Context(), application.CreateCommand{
		TenantID:    tenantID,
		DoctorID:    body.doctorID,
		PatientID:   body.patientID,
		ScheduledAt: body.scheduledAt,
	})
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeSuccess(w, http.StatusCreated, toAppointmentDTO(appointment))
}

func (a api) getByID(w http.ResponseWriter, r *http.Request, tenantID domain.TenantID) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	appointment, err := a.deps.Service.GetByID(r.Context(), tenantID, domain.AppointmentID(id))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeSuccess(w, http.StatusOK, toAppointmentDTO(appointment))
}

func (a api) listForDoctor(w http.ResponseWriter, r *http.Request, tenantID domain.TenantID) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	appointments, err := a.deps.Service.ListScheduledForDoctor(r.Context(), tenantID, domain.DoctorID(id))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	dtos := make([]appointmentDTO, 0, len(appointments))
	for _, appointment := range appointments {
		dtos = append(dtos, toAppointmentDTO(appointment))
	}
	writeSuccess(w, http.StatusOK, dtos)
}

// cancel ignores its request body: none, {}, or anything else (behavioral-contract §4.4).
func (a api) cancel(w http.ResponseWriter, r *http.Request, tenantID domain.TenantID) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	appointment, err := a.deps.Service.Cancel(r.Context(), tenantID, domain.AppointmentID(id))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	writeSuccess(w, http.StatusOK, toAppointmentDTO(appointment))
}

// fail answers err through the error table. Anything not in the table is unexpected: the client gets a
// generic 500, the log gets the details (ADR-0010).
func (a api) fail(w http.ResponseWriter, r *http.Request, err error) {
	mapped, known := mapError(err)
	if !known {
		a.deps.Logger.ErrorContext(r.Context(), "unexpected error while handling a request",
			"method", r.Method, "url", r.URL.RequestURI(), "error", err)
	}
	writeFailure(w, mapped)
}

// pathID returns the route's {id} in lower case, or answers 400 VALIDATION_FAILED.
func pathID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id, ok := parseUUID(r.PathValue("id"))
	if !ok {
		writeFailure(w, *validationFailed("the id in the path must be a UUID (8-4-4-4-12 hexadecimal digits)"))
	}
	return id, ok
}
