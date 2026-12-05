package postgres

import (
	"errors"

	"github.com/jackc/pgx/v5/pgconn"
)

const (
	uniqueViolation         = "23505"
	uniqueActiveAppointment = "unique_active_appointment"
)

// isActiveSlotConflict: ONLY the partial unique index means "slot taken" (ADR-0002, ADR-0010). Any other
// 23505 (e.g. a duplicate primary key) is an unexpected failure and must surface as such, not as a 409.
func isActiveSlotConflict(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == uniqueViolation && pgErr.ConstraintName == uniqueActiveAppointment
}
