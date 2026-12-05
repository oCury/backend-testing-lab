// Package postgres is the PostgreSQL adapter of application.AppointmentRepository (pgx/v5).
package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// Querier is what the repository needs to run SQL: a *pgxpool.Pool, or a pgx.Tx that the caller
// controls (the barrier-coordinated concurrency tests run the real repository inside open transactions).
type Querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

const (
	columns   = "id, tenant_id, doctor_id, patient_id, scheduled_at, status"
	insertSQL = "INSERT INTO appointments (" + columns + ") VALUES ($1, $2, $3, $4, $5, $6)"
	// Every read is tenant-scoped in SQL (ADR-0003): another tenant's id is indistinguishable from an unknown one.
	findByIDSQL = "SELECT " + columns + " FROM appointments WHERE id = $1 AND tenant_id = $2"
	// Same predicate and column order as unique_active_appointment, so the partial index can serve it sorted;
	// the ORDER BY is still required (the plan is not part of the contract).
	listScheduledSQL = "SELECT " + columns + " FROM appointments" +
		" WHERE tenant_id = $1 AND doctor_id = $2 AND status = 'scheduled' ORDER BY scheduled_at ASC"
	// Compare-and-set (ADR-0004): only a row that is still 'scheduled' transitions. Concurrent cancels of
	// the same row serialize on its row lock and exactly one of them gets the RETURNING row.
	cancelIfScheduledSQL = "UPDATE appointments SET status = 'cancelled'" +
		" WHERE id = $1 AND tenant_id = $2 AND status = 'scheduled' RETURNING " + columns
)

// Repository implements application.AppointmentRepository on PostgreSQL.
type Repository struct {
	db Querier
}

var _ application.AppointmentRepository = (*Repository)(nil)

// NewRepository returns a repository that runs its SQL on db.
func NewRepository(db Querier) *Repository {
	return &Repository{db: db}
}

func (r *Repository) Create(ctx context.Context, appointment domain.Appointment) error {
	_, err := r.db.Exec(ctx, insertSQL,
		string(appointment.ID()),
		string(appointment.TenantID()),
		string(appointment.DoctorID()),
		string(appointment.PatientID()),
		appointment.ScheduledAt(),
		string(appointment.Status()),
	)
	if isActiveSlotConflict(err) {
		return domain.ErrSlotUnavailable
	}
	if err != nil {
		return fmt.Errorf("insert appointment: %w", err)
	}
	return nil
}

func (r *Repository) FindByID(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (domain.Appointment, bool, error) {
	appointment, err := scanAppointment(r.db.QueryRow(ctx, findByIDSQL, string(id), string(tenantID)))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Appointment{}, false, nil
	}
	if err != nil {
		return domain.Appointment{}, false, fmt.Errorf("find appointment: %w", err)
	}
	return appointment, true, nil
}

func (r *Repository) ListScheduledForDoctor(ctx context.Context, tenantID domain.TenantID, doctorID domain.DoctorID) ([]domain.Appointment, error) {
	rows, err := r.db.Query(ctx, listScheduledSQL, string(tenantID), string(doctorID))
	if err != nil {
		return nil, fmt.Errorf("list scheduled appointments: %w", err)
	}
	listed, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Appointment, error) {
		return scanAppointment(row)
	})
	if err != nil {
		return nil, fmt.Errorf("read scheduled appointments: %w", err)
	}
	return listed, nil
}

func (r *Repository) CancelIfScheduled(ctx context.Context, tenantID domain.TenantID, id domain.AppointmentID) (application.CancelOutcome, error) {
	cancelled, err := scanAppointment(r.db.QueryRow(ctx, cancelIfScheduledSQL, string(id), string(tenantID)))
	if err == nil {
		return application.CancelOutcome{Kind: application.CancelOutcomeCancelled, Appointment: cancelled}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return application.CancelOutcome{}, fmt.Errorf("cancel appointment: %w", err)
	}
	// No transition: explain why with a tenant-scoped read.
	current, found, err := r.FindByID(ctx, tenantID, id)
	if err != nil {
		return application.CancelOutcome{}, err
	}
	if !found {
		return application.CancelOutcome{Kind: application.CancelOutcomeNotFound}, nil
	}
	return outcomeWithoutTransition(current)
}

func outcomeWithoutTransition(current domain.Appointment) (application.CancelOutcome, error) {
	switch current.Status() {
	case domain.StatusCancelled:
		return application.CancelOutcome{Kind: application.CancelOutcomeAlreadyCancelled, Appointment: current}, nil
	case domain.StatusCompleted:
		return application.CancelOutcome{Kind: application.CancelOutcomeNotCancellable, Appointment: current}, nil
	default:
		// Unreachable while statuses only move forward: the UPDATE would have matched a scheduled row.
		return application.CancelOutcome{}, fmt.Errorf("appointment %s is %s but the cancel update matched no row", current.ID(), current.Status())
	}
}

// scanAppointment reads one row in `columns` order. domain.Restore refuses a status it does not know,
// so a bad row is an error, never a silently cast value.
func scanAppointment(row pgx.Row) (domain.Appointment, error) {
	var id, tenantID, doctorID, patientID, status string
	var scheduledAt time.Time
	if err := row.Scan(&id, &tenantID, &doctorID, &patientID, &scheduledAt, &status); err != nil {
		return domain.Appointment{}, err
	}
	return domain.Restore(domain.Props{
		ID:          domain.AppointmentID(id),
		TenantID:    domain.TenantID(tenantID),
		DoctorID:    domain.DoctorID(doctorID),
		PatientID:   domain.PatientID(patientID),
		ScheduledAt: scheduledAt,
		Status:      domain.Status(status),
	})
}
