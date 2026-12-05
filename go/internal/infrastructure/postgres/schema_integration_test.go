//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres/pgtest"
)

const migrationVersion = "20261205200623"

// ADR-0007: the shared db/migrations files are applied by dbmate's Go library.
func TestMigrations_DbmateGoLibraryAppliesTheSharedMigrationFiles(t *testing.T) {
	pool := database.NewPool(t)
	ctx := context.Background()

	var version string
	if err := pool.QueryRow(ctx, "SELECT version FROM schema_migrations").Scan(&version); err != nil {
		t.Fatalf("read schema_migrations: %v", err)
	}
	if version != migrationVersion {
		t.Errorf("schema_migrations.version = %q, want %q", version, migrationVersion)
	}
}

// ADR-0002: the concurrency guard is a PARTIAL unique index on (tenant, doctor, instant).
func TestMigrations_CreateUniqueActiveAppointmentAsAPartialUniqueIndex(t *testing.T) {
	pool := database.NewPool(t)

	var definition string
	err := pool.QueryRow(context.Background(),
		"SELECT indexdef FROM pg_indexes WHERE tablename = 'appointments' AND indexname = 'unique_active_appointment'",
	).Scan(&definition)

	if err != nil {
		t.Fatalf("read pg_indexes: %v", err)
	}
	want := "CREATE UNIQUE INDEX unique_active_appointment ON public.appointments USING btree (tenant_id, doctor_id, scheduled_at) WHERE ((status)::text = 'scheduled'::text)"
	if definition != want {
		t.Errorf("indexdef = %q, want %q", definition, want)
	}
}

// The CHECK constraint keeps unknown statuses out of storage (23514).
func TestMigrations_RejectAStatusOutsideTheCheckConstraint(t *testing.T) {
	pool := database.NewPool(t)

	_, err := pool.Exec(context.Background(),
		`INSERT INTO appointments (id, tenant_id, doctor_id, patient_id, scheduled_at, status)
		 VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), now(), 'archived')`)

	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
		t.Fatalf("insert error = %v, want SQLSTATE 23514 (check_violation)", err)
	}
}

// ADR-0007: dbmate's rollback runs the down section, and migrate re-applies cleanly. It changes the
// schema, so it runs on a container of its own (pgtest.StartForTest registers the cleanups so that the
// pool closes before the container is terminated).
func TestMigrations_RollBackWithTheDownSectionAndReapplyCleanly(t *testing.T) {
	db, pool := pgtest.StartForTest(t)
	ctx := context.Background()

	if err := pgtest.Rollback(db.URI); err != nil {
		t.Fatalf("Rollback() error = %v", err)
	}
	var table *string
	if err := pool.QueryRow(ctx, "SELECT to_regclass('public.appointments')::text").Scan(&table); err != nil || table != nil {
		t.Fatalf("after rollback: to_regclass = %v (err %v), want NULL (table dropped)", table, err)
	}
	if err := pgtest.Migrate(db.URI); err != nil {
		t.Fatalf("Migrate() after rollback error = %v", err)
	}
	if err := pool.QueryRow(ctx, "SELECT to_regclass('public.appointments')::text").Scan(&table); err != nil || table == nil {
		t.Fatalf("after re-migrate: to_regclass = %v (err %v), want the table", table, err)
	}
}
