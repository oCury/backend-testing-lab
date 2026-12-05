package postgres

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

// Unit level (no Docker): which driver errors mean "slot taken". The integration suite proves the same
// against the real constraint.
func TestIsActiveSlotConflict(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{name: "23505 on unique_active_appointment", err: &pgconn.PgError{Code: "23505", ConstraintName: "unique_active_appointment"}, want: true},
		{name: "the same, wrapped", err: fmt.Errorf("insert: %w", &pgconn.PgError{Code: "23505", ConstraintName: "unique_active_appointment"}), want: true},
		{name: "23505 on the primary key", err: &pgconn.PgError{Code: "23505", ConstraintName: "appointments_pkey"}, want: false},
		{name: "another SQLSTATE naming the index", err: &pgconn.PgError{Code: "23514", ConstraintName: "unique_active_appointment"}, want: false},
		{name: "not a PostgreSQL error", err: errors.New("connection refused"), want: false},
		{name: "no error", err: nil, want: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := isActiveSlotConflict(tc.err); got != tc.want {
				t.Errorf("isActiveSlotConflict(%v) = %v, want %v", tc.err, got, tc.want)
			}
		})
	}
}
