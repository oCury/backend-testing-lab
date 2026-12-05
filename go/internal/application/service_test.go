package application_test

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/andrecury/backend-testing-lab/go/internal/application"
	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

var now13 = time.Date(2030, time.January, 15, 13, 0, 0, 0, time.UTC)

type harness struct {
	service    *application.AppointmentService
	repository *apptest.InMemoryRepository
	notifier   *apptest.RecordingNotifier
	logger     *apptest.RecordingLogger
}

func newHarness() harness {
	h := harness{
		repository: apptest.NewInMemoryRepository(),
		notifier:   &apptest.RecordingNotifier{},
		logger:     &apptest.RecordingLogger{},
	}
	h.service = application.NewAppointmentService(application.Dependencies{
		Repository: h.repository,
		Notifier:   h.notifier,
		Clock:      apptest.FixedClock{At: now13},
		Logger:     h.logger,
	})
	return h
}

func createCommand(scheduledAt time.Time) application.CreateCommand {
	return application.CreateCommand{
		TenantID:    apptest.TenantA,
		DoctorID:    apptest.Doctor1,
		PatientID:   apptest.Patient1,
		ScheduledAt: scheduledAt,
	}
}

// BR1 through the service: a fresh v4 id, status scheduled, and the row is persisted.
func TestCreate_PersistsAScheduledAppointmentWithAFreshID(t *testing.T) {
	ctx := context.Background()
	h := newHarness()

	created, err := h.service.Create(ctx, createCommand(apptest.Slot1400))

	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if parsed, parseErr := uuid.Parse(string(created.ID())); parseErr != nil || parsed.Version() != 4 {
		t.Errorf("ID() = %q, want a v4 UUID", created.ID())
	}
	if created.Status() != domain.StatusScheduled || !created.ScheduledAt().Equal(apptest.Slot1400) {
		t.Errorf("Create() = %+v, want scheduled at %v", created, apptest.Slot1400)
	}
	stored, found, _ := h.repository.FindByID(ctx, apptest.TenantA, created.ID())
	if !found || stored != created {
		t.Errorf("persisted = (%+v, found %v), want %+v", stored, found, created)
	}
}

// ADR-0005: notify only after the row is persisted. The check runs inside the notifier double.
func TestCreate_RequestsExactlyOneConfirmationOnlyAfterTheAppointmentIsPersisted(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	persistedWhenNotified := false
	h.notifier.Observe = func(n apptest.Notification) {
		_, persistedWhenNotified, _ = h.repository.FindByID(ctx, n.Appointment.TenantID(), n.Appointment.ID())
	}

	created, err := h.service.Create(ctx, createCommand(apptest.Slot1400))

	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	want := []apptest.Notification{{Kind: apptest.KindConfirmation, Appointment: created}}
	if got := h.notifier.Notifications(); !slices.Equal(got, want) {
		t.Fatalf("notifications = %+v, want %+v", got, want)
	}
	if !persistedWhenNotified {
		t.Error("the confirmation was requested before the appointment was persisted")
	}
}

// BR8: the repository rejects the insert, so no confirmation is requested.
func TestCreate_BR8_RequestsNoConfirmationWhenTheRepositoryRejectsTheInsert(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	if err := h.repository.Create(ctx, apptest.StoredAppointment(t, apptest.Overrides{})); err != nil {
		t.Fatal(err)
	}

	_, err := h.service.Create(ctx, createCommand(apptest.Slot1400))

	if !errors.Is(err, domain.ErrSlotUnavailable) {
		t.Fatalf("Create() error = %v, want ErrSlotUnavailable", err)
	}
	if got := h.notifier.Notifications(); len(got) != 0 {
		t.Errorf("notifications = %+v, want none", got)
	}
}

// Domain rules run before persistence: nothing is stored and nobody is notified.
func TestCreate_RejectsDomainRuleViolationsBeforePersisting(t *testing.T) {
	tests := []struct {
		name        string
		scheduledAt time.Time
		wantErr     error
	}{
		{name: "equal to the clock's now", scheduledAt: now13, wantErr: domain.ErrScheduledAtNotInFuture},
		{name: "off the slot grid", scheduledAt: apptest.Slot1400.Add(7 * time.Minute), wantErr: domain.ErrScheduledAtNotAligned},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			h := newHarness()

			_, err := h.service.Create(ctx, createCommand(tc.scheduledAt))

			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("Create() error = %v, want %v", err, tc.wantErr)
			}
			if listed, _ := h.repository.ListScheduledForDoctor(ctx, apptest.TenantA, apptest.Doctor1); len(listed) != 0 {
				t.Errorf("persisted %+v, want nothing", listed)
			}
			if got := h.notifier.Notifications(); len(got) != 0 {
				t.Errorf("notifications = %+v, want none", got)
			}
		})
	}
}

var errSMTPDown = errors.New("smtp: connection refused")

// BR9: the insert commits and the notifier fails: the result is still success, and the failure is logged.
func TestCreate_BR9_SucceedsAndLogsWhenTheConfirmationRequestFails(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	h.notifier.Err = errSMTPDown

	created, err := h.service.Create(ctx, createCommand(apptest.Slot1400))

	if err != nil {
		t.Fatalf("Create() error = %v, want nil (best-effort notification)", err)
	}
	if _, found, _ := h.repository.FindByID(ctx, apptest.TenantA, created.ID()); !found {
		t.Error("the appointment is not persisted")
	}
	assertLoggedNotificationFailure(t, h.logger, apptest.KindConfirmation, created.ID())
}

func assertLoggedNotificationFailure(t *testing.T, logger *apptest.RecordingLogger, kind string, id domain.AppointmentID) {
	t.Helper()
	entries := logger.Entries()
	if len(entries) != 1 {
		t.Fatalf("log entries = %+v, want exactly one", entries)
	}
	args := entries[0].Args
	for _, want := range []any{"notification", kind, "appointment_id", id, "error", errSMTPDown} {
		if !slices.Contains(args, want) {
			t.Errorf("log args = %v, want them to contain %v", args, want)
		}
	}
}

// GetByID returns any status in the caller's tenant; unknown and other-tenant ids are both not found (BR7).
func TestGetByID(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	completed := apptest.StoredAppointment(t, apptest.Overrides{Status: domain.StatusCompleted})
	if err := h.repository.Create(ctx, completed); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name     string
		tenantID domain.TenantID
		id       domain.AppointmentID
		want     domain.Appointment
		wantErr  error
	}{
		{name: "the tenant's appointment, any status", tenantID: apptest.TenantA, id: completed.ID(), want: completed},
		{name: "an unknown id", tenantID: apptest.TenantA, id: apptest.NewID(), wantErr: domain.ErrAppointmentNotFound},
		{name: "another tenant's id", tenantID: apptest.TenantB, id: completed.ID(), wantErr: domain.ErrAppointmentNotFound},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := h.service.GetByID(ctx, tc.tenantID, tc.id)

			if !errors.Is(err, tc.wantErr) || got != tc.want {
				t.Errorf("GetByID() = (%+v, %v), want (%+v, %v)", got, err, tc.want, tc.wantErr)
			}
		})
	}
}

func TestListScheduledForDoctor_ReturnsTheTenantsScheduledAppointmentsInOrder(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	late, errLate := h.service.Create(ctx, createCommand(apptest.Slot1400.Add(time.Hour)))
	early, errEarly := h.service.Create(ctx, createCommand(apptest.Slot1400))
	if errLate != nil || errEarly != nil {
		t.Fatal(errLate, errEarly)
	}

	listed, err := h.service.ListScheduledForDoctor(ctx, apptest.TenantA, apptest.Doctor1)

	if err != nil || !slices.Equal(listed, []domain.Appointment{early, late}) {
		t.Errorf("ListScheduledForDoctor() = (%+v, %v), want [early, late]", listed, err)
	}
}

func (h harness) mustCreate(t *testing.T) domain.Appointment {
	t.Helper()
	created, err := h.service.Create(context.Background(), createCommand(apptest.Slot1400))
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	return created
}

func (h harness) cancellationNotices() []apptest.Notification {
	var notices []apptest.Notification
	for _, n := range h.notifier.Notifications() {
		if n.Kind == apptest.KindCancellationNotice {
			notices = append(notices, n)
		}
	}
	return notices
}

// BR5: cancel a scheduled appointment → cancelled, and exactly one cancellation notice (D2).
func TestCancel_CancelsAScheduledAppointmentAndRequestsOneNotice(t *testing.T) {
	ctx := context.Background()
	h := newHarness()
	created := h.mustCreate(t)

	cancelled, err := h.service.Cancel(ctx, apptest.TenantA, created.ID())

	if err != nil || cancelled.Status() != domain.StatusCancelled || cancelled.ID() != created.ID() {
		t.Fatalf("Cancel() = (%+v, %v), want the appointment, cancelled", cancelled, err)
	}
	want := []apptest.Notification{{Kind: apptest.KindCancellationNotice, Appointment: cancelled}}
	if got := h.cancellationNotices(); !slices.Equal(got, want) {
		t.Errorf("cancellation notices = %+v, want %+v", got, want)
	}
}

// BR5 / ADR-0004: the outcomes that must NOT request a notice.
type cancelCase struct {
	name    string
	arrange func(t *testing.T, h harness) (domain.TenantID, domain.AppointmentID)
	check   func(t *testing.T, got domain.Appointment, err error)
}

func cancelWithoutTransitionCases() []cancelCase {
	return []cancelCase{
		{
			name: "a repeated cancel succeeds idempotently",
			arrange: func(t *testing.T, h harness) (domain.TenantID, domain.AppointmentID) {
				created := h.mustCreate(t)
				if _, err := h.repository.CancelIfScheduled(context.Background(), apptest.TenantA, created.ID()); err != nil {
					t.Fatal(err)
				}
				return apptest.TenantA, created.ID()
			},
			check: func(t *testing.T, got domain.Appointment, err error) {
				if err != nil || got.Status() != domain.StatusCancelled {
					t.Errorf("Cancel() = (%+v, %v), want the cancelled appointment", got, err)
				}
			},
		},
		{
			name: "a completed appointment is refused with an invalid transition",
			arrange: func(t *testing.T, h harness) (domain.TenantID, domain.AppointmentID) {
				completed := apptest.StoredAppointment(t, apptest.Overrides{Status: domain.StatusCompleted})
				if err := h.repository.Create(context.Background(), completed); err != nil {
					t.Fatal(err)
				}
				return apptest.TenantA, completed.ID()
			},
			check: func(t *testing.T, _ domain.Appointment, err error) {
				var transition *domain.InvalidStateTransitionError
				if !errors.As(err, &transition) || transition.From != domain.StatusCompleted || transition.To != domain.StatusCancelled {
					t.Errorf("Cancel() error = %v, want *InvalidStateTransitionError{completed → cancelled}", err)
				}
			},
		},
		{
			name: "an unknown id is not found",
			arrange: func(*testing.T, harness) (domain.TenantID, domain.AppointmentID) {
				return apptest.TenantA, apptest.NewID()
			},
			check: wantNotFound,
		},
		{
			name: "another tenant's id is not found, and the appointment stays scheduled",
			arrange: func(t *testing.T, h harness) (domain.TenantID, domain.AppointmentID) {
				return apptest.TenantB, h.mustCreate(t).ID()
			},
			check: wantNotFound,
		},
	}
}

func TestCancel_OutcomesWithoutATransitionRequestNoNotice(t *testing.T) {
	for _, tc := range cancelWithoutTransitionCases() {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness()
			tenantID, id := tc.arrange(t, h)

			got, err := h.service.Cancel(context.Background(), tenantID, id)

			tc.check(t, got, err)
			if notices := h.cancellationNotices(); len(notices) != 0 {
				t.Errorf("cancellation notices = %+v, want none", notices)
			}
			if listed, _ := h.repository.ListScheduledForDoctor(context.Background(), apptest.TenantA, apptest.Doctor1); tenantID == apptest.TenantB && len(listed) != 1 {
				t.Errorf("tenant A's scheduled appointments = %+v, want the one created", listed)
			}
		})
	}
}

func wantNotFound(t *testing.T, got domain.Appointment, err error) {
	t.Helper()
	if !errors.Is(err, domain.ErrAppointmentNotFound) || got != (domain.Appointment{}) {
		t.Errorf("Cancel() = (%+v, %v), want ErrAppointmentNotFound and a zero appointment", got, err)
	}
}

// cancelStub returns a fixed CancelIfScheduled result; everything else is the in-memory fake.
type cancelStub struct {
	*apptest.InMemoryRepository
	outcome application.CancelOutcome
}

func (s cancelStub) CancelIfScheduled(context.Context, domain.TenantID, domain.AppointmentID) (application.CancelOutcome, error) {
	return s.outcome, nil
}

// A repository that answers with a kind the service does not know is a bug: fail loudly, never guess.
func TestCancel_RejectsAnOutcomeKindItDoesNotKnow(t *testing.T) {
	notifier := &apptest.RecordingNotifier{}
	service := application.NewAppointmentService(application.Dependencies{
		Repository: cancelStub{InMemoryRepository: apptest.NewInMemoryRepository()},
		Notifier:   notifier,
		Clock:      apptest.FixedClock{At: now13},
		Logger:     &apptest.RecordingLogger{},
	})

	_, err := service.Cancel(context.Background(), apptest.TenantA, apptest.NewID())

	if err == nil || errors.Is(err, domain.ErrAppointmentNotFound) {
		t.Errorf("Cancel() error = %v, want an unexpected-outcome error", err)
	}
	if got := notifier.Notifications(); len(got) != 0 {
		t.Errorf("notifications = %+v, want none", got)
	}
}

// BR9 for cancel: the transition is committed, the notice fails, the cancel still succeeds and is logged.
func TestCancel_SucceedsAndLogsWhenTheCancellationNoticeFails(t *testing.T) {
	h := newHarness()
	created := h.mustCreate(t)
	h.notifier.Err = errSMTPDown

	cancelled, err := h.service.Cancel(context.Background(), apptest.TenantA, created.ID())

	if err != nil || cancelled.Status() != domain.StatusCancelled {
		t.Fatalf("Cancel() = (%+v, %v), want the cancelled appointment", cancelled, err)
	}
	assertLoggedNotificationFailure(t, h.logger, apptest.KindCancellationNotice, created.ID())
}

// Unexpected storage failures are returned unchanged (wrapped or not, errors.Is still finds them) and
// never turned into a domain answer such as "not found".
func TestService_PropagatesRepositoryFailures(t *testing.T) {
	errDatabaseDown := errors.New("connection refused")
	notifier := &apptest.RecordingNotifier{}
	service := application.NewAppointmentService(application.Dependencies{
		Repository: apptest.FailingRepository{Err: errDatabaseDown},
		Notifier:   notifier,
		Clock:      apptest.FixedClock{At: now13},
		Logger:     &apptest.RecordingLogger{},
	})
	ctx := context.Background()
	calls := map[string]func() error{
		"Create":  func() error { _, err := service.Create(ctx, createCommand(apptest.Slot1400)); return err },
		"GetByID": func() error { _, err := service.GetByID(ctx, apptest.TenantA, apptest.NewID()); return err },
		"ListScheduledForDoctor": func() error {
			_, err := service.ListScheduledForDoctor(ctx, apptest.TenantA, apptest.Doctor1)
			return err
		},
		"Cancel": func() error { _, err := service.Cancel(ctx, apptest.TenantA, apptest.NewID()); return err },
	}
	for name, call := range calls {
		t.Run(name, func(t *testing.T) {
			if err := call(); !errors.Is(err, errDatabaseDown) {
				t.Errorf("%s error = %v, want the repository's error", name, err)
			}
		})
	}
	if got := notifier.Notifications(); len(got) != 0 {
		t.Errorf("notifications = %+v, want none", got)
	}
}
