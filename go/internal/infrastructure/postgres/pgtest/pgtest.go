//go:build integration

// Package pgtest runs a throwaway PostgreSQL 16 for integration tests: Testcontainers on a dynamic port,
// readiness by wait strategy (no sleeps), and the real db/migrations applied with dbmate's Go library
// (ADR-0007). There is no fallback: when Docker is unavailable, Start fails and the tests fail loudly.
package pgtest

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"
)

const (
	image = "postgres:16-alpine"
	// The credentials only exist inside a throwaway container bound to a random host port.
	databaseName = "appointments"
	username     = "lab"
	password     = "lab"
	// StartTimeout bounds container start + migrations.
	StartTimeout = 2 * time.Minute
	// cleanupTimeout bounds each cleanup; cleanups get a fresh context because the test's may be done.
	cleanupTimeout = 30 * time.Second
)

// Database is one running container with the migrations applied.
type Database struct {
	container *tcpostgres.PostgresContainer
	// URI is the dynamic connection string (random host port, sslmode=disable for dbmate's driver).
	URI string
}

// Start runs the container, waits for readiness and applies the migrations.
func Start(ctx context.Context) (*Database, error) {
	container, err := tcpostgres.Run(ctx, image,
		tcpostgres.WithDatabase(databaseName),
		tcpostgres.WithUsername(username),
		tcpostgres.WithPassword(password),
		tcpostgres.BasicWaitStrategies(),
	)
	if err != nil {
		return nil, fmt.Errorf("start %s: %w", image, err)
	}
	database := &Database{container: container}
	if database.URI, err = container.ConnectionString(ctx, "sslmode=disable"); err != nil {
		return nil, joinTerminate(database, fmt.Errorf("connection string: %w", err))
	}
	if err := Migrate(database.URI); err != nil {
		return nil, joinTerminate(database, err)
	}
	return database, nil
}

// Terminate stops and removes the container, with its own fresh context.
func (d *Database) Terminate() error {
	ctx, cancel := context.WithTimeout(context.Background(), cleanupTimeout)
	defer cancel()
	return testcontainers.TerminateContainer(d.container, testcontainers.StopContext(ctx))
}

// NewPool opens a pool on the database for one test, after emptying the table, and closes it in a
// t.Cleanup. A pool always closes before the container it points at is terminated.
func (d *Database) NewPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), cleanupTimeout)
	defer cancel()
	pool, err := pgxpool.New(ctx, d.URI)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "TRUNCATE appointments"); err != nil {
		t.Fatalf("TRUNCATE appointments: %v", err)
	}
	return pool
}

// StartForTest runs a container that belongs to one test (for tests that change the schema). Cleanups
// run last-in-first-out, so Terminate is registered BEFORE the pool's Close: the pool closes first.
func StartForTest(t *testing.T) (*Database, *pgxpool.Pool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), StartTimeout)
	defer cancel()
	database, err := Start(ctx)
	if err != nil {
		t.Fatalf("pgtest.Start: %v", err)
	}
	t.Cleanup(func() {
		if err := database.Terminate(); err != nil {
			t.Errorf("terminate container: %v", err)
		}
	})
	pool, err := pgxpool.New(ctx, database.URI)
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	return database, pool
}

func joinTerminate(database *Database, err error) error {
	return errors.Join(err, database.Terminate())
}
