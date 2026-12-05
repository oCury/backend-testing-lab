//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres"
)

// fanOut runs call concurrentRequests times at once: every goroutine waits on the start channel, which is
// closed only when all of them exist, so they reach the database together.
func fanOut(call func() error) []error {
	start := make(chan struct{})
	errs := make([]error, concurrentRequests)
	var wg sync.WaitGroup
	for i := range concurrentRequests {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			errs[i] = call()
		}()
	}
	close(start)
	wg.Wait()
	return errs
}

// BR3, naive version (testing-strategy §6.1): concurrent creates for one slot. Evidence, not proof: the
// goroutines may still be serialized by timing. The barrier tests below are the proof.
func TestConcurrency_NaiveConcurrentCreatesForOneSlotBookItOnce(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	h := newService(pool)
	command := application.CreateCommand{
		TenantID: apptest.TenantA, DoctorID: apptest.Doctor1, PatientID: apptest.Patient1, ScheduledAt: apptest.Slot1400,
	}

	errs := fanOut(func() error { _, err := h.service.Create(ctx, command); return err })

	succeeded, unavailable := 0, 0
	for _, err := range errs {
		switch {
		case err == nil:
			succeeded++
		case errors.Is(err, domain.ErrSlotUnavailable):
			unavailable++
		default:
			t.Errorf("unexpected error: %v", err)
		}
	}
	if succeeded != 1 || unavailable != concurrentRequests-1 {
		t.Errorf("results = %d succeeded, %d ErrSlotUnavailable; want 1 and %d", succeeded, unavailable, concurrentRequests-1)
	}
	if rows := countRows(t, pool, "status = 'scheduled'"); rows != 1 {
		t.Errorf("scheduled rows = %d, want 1", rows)
	}
	if confirmations := h.count(apptest.KindConfirmation); confirmations != 1 {
		t.Errorf("confirmations = %d, want 1", confirmations)
	}
}

// ADR-0004 / contract §7: concurrent cancels of one scheduled appointment all succeed, and exactly one
// cancellation notice is requested (only the call that performed the transition notifies).
func TestConcurrency_ConcurrentCancelsRequestExactlyOneNotice(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	h := newService(pool)
	created, err := h.service.Create(ctx, application.CreateCommand{
		TenantID: apptest.TenantA, DoctorID: apptest.Doctor1, PatientID: apptest.Patient1, ScheduledAt: apptest.Slot1400,
	})
	if err != nil {
		t.Fatal(err)
	}

	errs := fanOut(func() error {
		cancelled, err := h.service.Cancel(ctx, apptest.TenantA, created.ID())
		if err == nil && cancelled.Status() != domain.StatusCancelled {
			return errors.New("cancel returned status " + string(cancelled.Status()))
		}
		return err
	})

	if err := errors.Join(errs...); err != nil {
		t.Errorf("cancel errors: %v", err)
	}
	if notices := h.count(apptest.KindCancellationNotice); notices != 1 {
		t.Errorf("cancellation notices = %d, want exactly 1", notices)
	}
}

// BR3, rigorous version (testing-strategy §6.2): two transactions run the REAL repository code. A inserts
// and holds its uncommitted index entry; B inserts the same slot and is SEEN blocked on A in
// pg_stat_activity (the barrier). Then A finishes, and B's outcome depends only on A's decision.
func TestConcurrency_BarrierCoordinatedCreates(t *testing.T) {
	tests := []struct {
		name    string
		finishA func(context.Context, session) error
		wantB   error
	}{
		{name: "A commits: B gets ErrSlotUnavailable", finishA: func(ctx context.Context, s session) error { return s.tx.Commit(ctx) }, wantB: domain.ErrSlotUnavailable},
		{name: "A rolls back: B's insert succeeds", finishA: func(ctx context.Context, s session) error { return s.tx.Rollback(ctx) }, wantB: nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			pool := database.NewPool(t)
			a, b := beginSession(t, pool), beginSession(t, pool)
			fromA := apptest.StoredAppointment(t, apptest.Overrides{})
			mustCreateIn(t, a, fromA)
			fromB := apptest.StoredAppointment(t, apptest.Overrides{})
			resultB := make(chan error, 1)
			go func() { resultB <- postgres.NewRepository(b.tx).Create(ctx, fromB) }()

			waitUntilBlockedOnLock(t, pool, b.pid)
			if err := tc.finishA(ctx, a); err != nil {
				t.Fatalf("finish A: %v", err)
			}

			if err := <-resultB; !errors.Is(err, tc.wantB) {
				t.Fatalf("B's Create() error = %v, want %v", err, tc.wantB)
			}
			winner := fromA
			if tc.wantB == nil {
				if err := b.tx.Commit(ctx); err != nil {
					t.Fatalf("commit B: %v", err)
				}
				winner = fromB
			}
			// Spec §9: the final persisted state — exactly one row, the winner's, and it is scheduled.
			if all, won := countRows(t, pool, "true"), countRows(t, pool, "status = 'scheduled' AND id = $1", string(winner.ID())); all != 1 || won != 1 {
				t.Errorf("persisted rows = %d (winner's scheduled rows %d), want exactly the winner's one", all, won)
			}
		})
	}
}

// ADR-0004 with a barrier: A cancels (holding the row lock), B's cancel of the same row is SEEN blocked;
// after A commits, B re-checks the row under READ COMMITTED and reports already_cancelled.
func TestConcurrency_BarrierCoordinatedCancels(t *testing.T) {
	ctx := context.Background()
	pool := database.NewPool(t)
	appointment := apptest.StoredAppointment(t, apptest.Overrides{})
	if err := postgres.NewRepository(pool).Create(ctx, appointment); err != nil {
		t.Fatal(err)
	}
	a, b := beginSession(t, pool), beginSession(t, pool)
	outcomeA, err := postgres.NewRepository(a.tx).CancelIfScheduled(ctx, apptest.TenantA, appointment.ID())
	if err != nil || outcomeA.Kind != application.CancelOutcomeCancelled {
		t.Fatalf("A's cancel = (%+v, %v), want CancelOutcomeCancelled", outcomeA, err)
	}
	type result struct {
		outcome application.CancelOutcome
		err     error
	}
	resultB := make(chan result, 1)
	go func() {
		outcome, err := postgres.NewRepository(b.tx).CancelIfScheduled(ctx, apptest.TenantA, appointment.ID())
		resultB <- result{outcome, err}
	}()

	waitUntilBlockedOnLock(t, pool, b.pid)
	if err := a.tx.Commit(ctx); err != nil {
		t.Fatalf("commit A: %v", err)
	}

	if got := <-resultB; got.err != nil || got.outcome.Kind != application.CancelOutcomeAlreadyCancelled {
		t.Errorf("B's cancel = (%+v, %v), want CancelOutcomeAlreadyCancelled", got.outcome, got.err)
	}
}

func mustCreateIn(t *testing.T, s session, appointment domain.Appointment) {
	t.Helper()
	if err := postgres.NewRepository(s.tx).Create(context.Background(), appointment); err != nil {
		t.Fatalf("Create() in transaction: %v", err)
	}
}
