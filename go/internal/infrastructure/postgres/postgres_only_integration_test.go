//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

// Only unique_active_appointment maps to ErrSlotUnavailable: a duplicate primary key is a 23505 on
// another constraint and must surface unchanged, reachable with errors.As.
func TestRepository_LetsADuplicatePrimaryKeyPropagateAsAPgError(t *testing.T) {
	repository := postgres.NewRepository(database.NewPool(t))
	ctx := context.Background()
	first := apptest.StoredAppointment(t, apptest.Overrides{})
	if err := repository.Create(ctx, first); err != nil {
		t.Fatal(err)
	}

	err := repository.Create(ctx, apptest.StoredAppointment(t, apptest.Overrides{ID: first.ID(), ScheduledAt: apptest.Slot1400.Add(time.Hour)}))

	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23505" || pgErr.ConstraintName != "appointments_pkey" {
		t.Fatalf("Create() error = %v, want a *pgconn.PgError 23505 on appointments_pkey", err)
	}
	if errors.Is(err, domain.ErrSlotUnavailable) {
		t.Error("a duplicate primary key was reported as ErrSlotUnavailable")
	}
}

// TIMESTAMPTZ stores an instant: a session in another time zone reads back the same instant, in UTC.
func TestRepository_RoundTripsTheInstantWhateverTheSessionTimeZone(t *testing.T) {
	ctx := context.Background()
	config, err := pgxpool.ParseConfig(database.URI)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["timezone"] = "America/Sao_Paulo"
	database.NewPool(t) // empties the table
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	repository := postgres.NewRepository(pool)
	appointment := apptest.StoredAppointment(t, apptest.Overrides{ScheduledAt: time.Date(2030, 1, 15, 23, 45, 0, 0, time.UTC)})

	if err := repository.Create(ctx, appointment); err != nil {
		t.Fatal(err)
	}
	found, ok, err := repository.FindByID(ctx, apptest.TenantA, appointment.ID())

	var sessionZone string
	if scanErr := pool.QueryRow(ctx, "SHOW timezone").Scan(&sessionZone); scanErr != nil || sessionZone != "America/Sao_Paulo" {
		t.Fatalf("session time zone = %q (err %v), want America/Sao_Paulo", sessionZone, scanErr)
	}
	if err != nil || !ok || found != appointment || found.ScheduledAt().Location() != time.UTC {
		t.Errorf("FindByID() = (%v, %v, %v), want %v in UTC", found.ScheduledAt(), ok, err, appointment.ScheduledAt())
	}
}

// The doctor's schedule is ordered by ORDER BY, not by whichever plan PostgreSQL picks: with index scans
// disabled the rows come from a sequential scan in insertion order, and must still be ascending.
func TestRepository_OrdersTheScheduleByOrderByNotByThePlan(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release() // the pool is this test's own and closes at its end, so the SET cannot leak
	if _, err := conn.Exec(ctx, "SET enable_indexscan = off; SET enable_bitmapscan = off; SET enable_indexonlyscan = off"); err != nil {
		t.Fatal(err)
	}
	repository := postgres.NewRepository(conn)
	late := apptest.StoredAppointment(t, apptest.Overrides{ScheduledAt: apptest.Slot1400.Add(2 * time.Hour)})
	early := apptest.StoredAppointment(t, apptest.Overrides{ScheduledAt: apptest.Slot1400})
	middle := apptest.StoredAppointment(t, apptest.Overrides{ScheduledAt: apptest.Slot1400.Add(time.Hour)})
	for _, appointment := range []domain.Appointment{late, early, middle} {
		if err := repository.Create(ctx, appointment); err != nil {
			t.Fatal(err)
		}
	}

	listed, err := repository.ListScheduledForDoctor(ctx, apptest.TenantA, apptest.Doctor1)

	if err != nil || len(listed) != 3 || listed[0] != early || listed[1] != middle || listed[2] != late {
		t.Errorf("ListScheduledForDoctor() = (%v, %v), want [early, middle, late]", listed, err)
	}
}

// A database failure is an error, never a domain answer: FindByID must not report "not found" and
// CancelIfScheduled must not report CancelOutcomeNotFound when the query itself failed.
func TestRepository_ReportsDatabaseFailuresAsErrorsNotAsDomainAnswers(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	repository := postgres.NewRepository(pool)
	pool.Close() // every later query fails: "closed pool"

	_, found, findErr := repository.FindByID(ctx, apptest.TenantA, apptest.NewID())
	listed, listErr := repository.ListScheduledForDoctor(ctx, apptest.TenantA, apptest.Doctor1)
	outcome, cancelErr := repository.CancelIfScheduled(ctx, apptest.TenantA, apptest.NewID())
	createErr := repository.Create(ctx, apptest.StoredAppointment(t, apptest.Overrides{}))

	if findErr == nil || found {
		t.Errorf("FindByID = (found %v, err %v), want an error", found, findErr)
	}
	if listErr == nil || listed != nil {
		t.Errorf("ListScheduledForDoctor = (%v, %v), want an error", listed, listErr)
	}
	if cancelErr == nil || outcome.Kind == application.CancelOutcomeNotFound {
		t.Errorf("CancelIfScheduled = (%+v, %v), want an error", outcome, cancelErr)
	}
	if createErr == nil || errors.Is(createErr, domain.ErrSlotUnavailable) {
		t.Errorf("Create error = %v, want a non-domain error", createErr)
	}
}
