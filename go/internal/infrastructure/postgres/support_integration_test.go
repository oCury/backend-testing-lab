//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

const (
	// lockWaitDeadline bounds how long a barrier test waits to SEE the second transaction block.
	lockWaitDeadline = 5 * time.Second
	lockPollInterval = 10 * time.Millisecond
	// Per-transaction timeouts: a broken barrier test fails fast instead of hanging the run.
	sessionTimeoutsSQL = "SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '10s'"
	cleanupTimeout     = 10 * time.Second
	rowAsJSONSQL       = "SELECT row_to_json(a)::text FROM appointments a WHERE id = $1"
	// concurrentRequests is the fan-out of the naive concurrency tests.
	concurrentRequests = 10
)

// session is one open transaction on its own pooled connection, with the backend pid that
// pg_stat_activity reports for it.
type session struct {
	tx  pgx.Tx
	pid uint32
}

// beginSession opens a transaction and registers its rollback (a no-op after a commit) with a fresh context.
func beginSession(t *testing.T, pool *pgxpool.Pool) session {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	t.Cleanup(func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), cleanupTimeout)
		defer cancel()
		if err := tx.Rollback(cleanupCtx); err != nil && !errors.Is(err, pgx.ErrTxClosed) {
			t.Errorf("rollback: %v", err)
		}
	})
	if _, err := tx.Exec(ctx, sessionTimeoutsSQL); err != nil {
		t.Fatalf("set timeouts: %v", err)
	}
	return session{tx: tx, pid: tx.Conn().PgConn().PID()}
}

// waitUntilBlockedOnLock polls pg_stat_activity until the backend waits on a heavyweight lock: the
// barrier that proves the two transactions really overlap.
func waitUntilBlockedOnLock(t *testing.T, pool *pgxpool.Pool, pid uint32) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), lockWaitDeadline)
	defer cancel()
	ticker := time.NewTicker(lockPollInterval)
	defer ticker.Stop()
	for {
		var waitEventType *string
		err := pool.QueryRow(ctx, "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1", pid).Scan(&waitEventType)
		if err == nil && waitEventType != nil && *waitEventType == "Lock" {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("backend %d did not block on a lock within %v (last error: %v)", pid, lockWaitDeadline, err)
		case <-ticker.C:
		}
	}
}

// rowAsJSON is the stored row, byte for byte as PostgreSQL renders it.
func rowAsJSON(t *testing.T, pool *pgxpool.Pool, id domain.AppointmentID) string {
	t.Helper()
	var row string
	if err := pool.QueryRow(context.Background(), rowAsJSONSQL, string(id)).Scan(&row); err != nil {
		t.Fatalf("read row %s: %v", id, err)
	}
	return row
}

// countRows counts the appointments matching a SQL predicate.
func countRows(t *testing.T, pool *pgxpool.Pool, where string, args ...any) int {
	t.Helper()
	var count int
	if err := pool.QueryRow(context.Background(), "SELECT count(*) FROM appointments WHERE "+where, args...).Scan(&count); err != nil {
		t.Fatalf("count rows: %v", err)
	}
	return count
}

type serviceHarness struct {
	service  *application.AppointmentService
	notifier *apptest.RecordingNotifier
}

// newService wires the real service to the real repository on pool, with a recording notifier.
func newService(pool *pgxpool.Pool) serviceHarness {
	notifier := &apptest.RecordingNotifier{}
	return serviceHarness{
		notifier: notifier,
		service: application.NewAppointmentService(application.Dependencies{
			Repository: postgres.NewRepository(pool),
			Notifier:   notifier,
			Clock:      apptest.FixedClock{At: apptest.Slot1400.Add(-time.Hour)},
			Logger:     &apptest.RecordingLogger{},
		}),
	}
}

func (h serviceHarness) count(kind string) int {
	count := 0
	for _, n := range h.notifier.Notifications() {
		if n.Kind == kind {
			count++
		}
	}
	return count
}
