package domain_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

const (
	appointmentID domain.AppointmentID = "33333333-3333-4333-8333-333333333333"
	tenantA       domain.TenantID      = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	doctor1       domain.DoctorID      = "11111111-1111-4111-8111-111111111111"
	patient1      domain.PatientID     = "22222222-2222-4222-8222-222222222222"
)

var (
	now13  = time.Date(2030, time.January, 15, 13, 0, 0, 0, time.UTC)
	slot14 = time.Date(2030, time.January, 15, 14, 0, 0, 0, time.UTC)
)

func newInput(scheduledAt time.Time) domain.NewAppointment {
	return domain.NewAppointment{
		ID:          appointmentID,
		TenantID:    tenantA,
		DoctorID:    doctor1,
		PatientID:   patient1,
		ScheduledAt: scheduledAt,
	}
}

// BR1
func TestSchedule_CreatesAValidFutureAppointmentWithStatusScheduled(t *testing.T) {
	got, err := domain.Schedule(newInput(slot14), now13)

	if err != nil {
		t.Fatalf("Schedule() error = %v, want nil", err)
	}
	if got.Status() != domain.StatusScheduled {
		t.Errorf("Status() = %q, want %q", got.Status(), domain.StatusScheduled)
	}
	if got.ID() != appointmentID || got.TenantID() != tenantA || got.DoctorID() != doctor1 || got.PatientID() != patient1 {
		t.Errorf("ids = (%s, %s, %s, %s), want the input ids", got.ID(), got.TenantID(), got.DoctorID(), got.PatientID())
	}
	if !got.ScheduledAt().Equal(slot14) {
		t.Errorf("ScheduledAt() = %v, want %v", got.ScheduledAt(), slot14)
	}
}

// BR2: "future" is judged against the injected now, never the wall clock.
func TestSchedule_RejectsAScheduledAtThatIsNotStrictlyLaterThanNow(t *testing.T) {
	tests := []struct {
		name        string
		now         time.Time
		scheduledAt time.Time
	}{
		{name: "in the past", now: slot14, scheduledAt: slot14.Add(-15 * time.Minute)},
		{name: "equal to now (strictly later is required)", now: slot14, scheduledAt: slot14},
		{name: "a 2030 slot judged by an injected 2040 now", now: slot14.AddDate(10, 0, 0), scheduledAt: slot14},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := domain.Schedule(newInput(tc.scheduledAt), tc.now)

			if !errors.Is(err, domain.ErrScheduledAtNotInFuture) {
				t.Fatalf("Schedule() error = %v, want ErrScheduledAtNotInFuture", err)
			}
		})
	}
}

// D1 / ADR-0008: a future scheduled_at must sit on the 15-minute grid, evaluated on the instant (UTC).
func TestSchedule_EnforcesTheFifteenMinuteSlotGrid(t *testing.T) {
	plus0520 := time.FixedZone("+05:20", 5*60*60+20*60)
	plus0530 := time.FixedZone("+05:30", 5*60*60+30*60)
	tests := []struct {
		name        string
		scheduledAt time.Time
		wantErr     error
	}{
		{name: "minutes off the grid", scheduledAt: slot14.Add(7 * time.Minute), wantErr: domain.ErrScheduledAtNotAligned},
		{name: "non-zero seconds", scheduledAt: slot14.Add(30 * time.Second), wantErr: domain.ErrScheduledAtNotAligned},
		{name: "non-zero milliseconds", scheduledAt: slot14.Add(time.Millisecond), wantErr: domain.ErrScheduledAtNotAligned},
		{name: "non-zero nanoseconds", scheduledAt: slot14.Add(time.Nanosecond), wantErr: domain.ErrScheduledAtNotAligned},
		{name: "local :00 that is :40 in UTC (+05:20)", scheduledAt: time.Date(2030, 1, 15, 20, 0, 0, 0, plus0520), wantErr: domain.ErrScheduledAtNotAligned},
		{name: ":15 is on the grid", scheduledAt: slot14.Add(15 * time.Minute)},
		{name: ":30 is on the grid", scheduledAt: slot14.Add(30 * time.Minute)},
		{name: ":45 is on the grid", scheduledAt: slot14.Add(45 * time.Minute)},
		{name: "local :00 that is :30 in UTC (+05:30)", scheduledAt: time.Date(2030, 1, 15, 20, 0, 0, 0, plus0530)},
	}
	if domain.SlotMinutes != 15 {
		t.Fatalf("SlotMinutes = %d, want 15", domain.SlotMinutes)
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := domain.Schedule(newInput(tc.scheduledAt), now13)

			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("Schedule() error = %v, want %v", err, tc.wantErr)
			}
		})
	}
}

// Contract §5 validation order: the future rule is checked before the grid.
func TestSchedule_ReportsTheFutureRuleFirstForAPastAndMisalignedInstant(t *testing.T) {
	_, err := domain.Schedule(newInput(now13.Add(-7*time.Minute)), now13)

	if !errors.Is(err, domain.ErrScheduledAtNotInFuture) {
		t.Fatalf("Schedule() error = %v, want ErrScheduledAtNotInFuture", err)
	}
}

// Value semantics: the instant is normalized to UTC, so equal appointments compare equal with ==
// whatever zone the input was expressed in (and the output is always UTC, contract §2).
func TestSchedule_NormalizesTheInstantToUTCSoEqualValuesCompareEqual(t *testing.T) {
	saoPaulo := time.FixedZone("-03:00", -3*60*60)
	fromUTC, errUTC := domain.Schedule(newInput(slot14), now13)
	fromOffset, errOffset := domain.Schedule(newInput(slot14.In(saoPaulo)), now13)

	if errUTC != nil || errOffset != nil {
		t.Fatalf("Schedule() errors = %v, %v", errUTC, errOffset)
	}
	if fromOffset.ScheduledAt().Location() != time.UTC {
		t.Errorf("ScheduledAt().Location() = %v, want UTC", fromOffset.ScheduledAt().Location())
	}
	if fromUTC != fromOffset {
		t.Errorf("appointments for the same instant differ: %+v != %+v", fromUTC, fromOffset)
	}
}

func restoreProps(status domain.Status) domain.Props {
	return domain.Props{
		ID:          appointmentID,
		TenantID:    tenantA,
		DoctorID:    doctor1,
		PatientID:   patient1,
		ScheduledAt: slot14,
		Status:      status,
	}
}

func TestRestore_RehydratesAnExistingAppointment(t *testing.T) {
	berlin := time.FixedZone("+01:00", 60*60)
	pastInstant := slot14.AddDate(-20, 0, 0).Add(7 * time.Minute).In(berlin)
	tests := []struct {
		name        string
		status      domain.Status
		scheduledAt time.Time
	}{
		{name: "scheduled", status: domain.StatusScheduled, scheduledAt: slot14},
		{name: "cancelled", status: domain.StatusCancelled, scheduledAt: slot14},
		{name: "completed, in the past and off the grid (no creation rules)", status: domain.StatusCompleted, scheduledAt: pastInstant},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			props := restoreProps(tc.status)
			props.ScheduledAt = tc.scheduledAt

			got, err := domain.Restore(props)

			if err != nil {
				t.Fatalf("Restore() error = %v", err)
			}
			if got.Status() != tc.status || got.ID() != appointmentID || got.TenantID() != tenantA {
				t.Errorf("Restore() = %+v, want status %q and the given ids", got, tc.status)
			}
			if !got.ScheduledAt().Equal(tc.scheduledAt) || got.ScheduledAt().Location() != time.UTC {
				t.Errorf("ScheduledAt() = %v, want %v in UTC", got.ScheduledAt(), tc.scheduledAt)
			}
		})
	}
}

func TestRestore_RefusesAStatusTheDomainDoesNotKnow(t *testing.T) {
	_, err := domain.Restore(restoreProps(domain.Status("archived")))

	if !errors.Is(err, domain.ErrUnknownStatus) {
		t.Fatalf("Restore() error = %v, want ErrUnknownStatus", err)
	}
}

func mustRestore(t *testing.T, status domain.Status) domain.Appointment {
	t.Helper()
	appointment, err := domain.Restore(restoreProps(status))
	if err != nil {
		t.Fatalf("Restore(%q) error = %v", status, err)
	}
	return appointment
}

// BR5 / ADR-0004: the cancel transition table.
func TestAppointment_Cancel(t *testing.T) {
	tests := []struct {
		name             string
		from             domain.Status
		wantStatus       domain.Status
		wantTransitioned bool
	}{
		{name: "scheduled becomes cancelled", from: domain.StatusScheduled, wantStatus: domain.StatusCancelled, wantTransitioned: true},
		{name: "cancelled is idempotent and does not transition", from: domain.StatusCancelled, wantStatus: domain.StatusCancelled, wantTransitioned: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			original := mustRestore(t, tc.from)

			got, err := original.Cancel()

			if err != nil {
				t.Fatalf("Cancel() error = %v", err)
			}
			if got.Appointment.Status() != tc.wantStatus || got.Transitioned != tc.wantTransitioned {
				t.Errorf("Cancel() = (status %q, transitioned %v), want (%q, %v)",
					got.Appointment.Status(), got.Transitioned, tc.wantStatus, tc.wantTransitioned)
			}
			if original.Status() != tc.from {
				t.Errorf("the receiver changed: status %q, want %q", original.Status(), tc.from)
			}
			if got.Appointment.ID() != original.ID() || !got.Appointment.ScheduledAt().Equal(original.ScheduledAt()) {
				t.Errorf("Cancel() changed identity or instant: %+v vs %+v", got.Appointment, original)
			}
		})
	}
}

func TestAppointment_CancelRefusesACompletedAppointment(t *testing.T) {
	completed := mustRestore(t, domain.StatusCompleted)

	_, err := completed.Cancel()

	if !errors.Is(err, domain.ErrInvalidStateTransition) {
		t.Fatalf("Cancel() error = %v, want ErrInvalidStateTransition", err)
	}
	var transition *domain.InvalidStateTransitionError
	if !errors.As(err, &transition) || transition.From != domain.StatusCompleted || transition.To != domain.StatusCancelled {
		t.Errorf("Cancel() error = %#v, want *InvalidStateTransitionError{From: completed, To: cancelled}", err)
	}
	if msg := err.Error(); !strings.Contains(msg, "completed") || !strings.Contains(msg, "cancelled") {
		t.Errorf("Error() = %q, want it to name both statuses", msg)
	}
	if completed.Status() != domain.StatusCompleted {
		t.Errorf("the receiver changed: status %q", completed.Status())
	}
}
