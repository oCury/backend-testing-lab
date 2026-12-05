package apptest

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// FixedClock always returns the same instant.
type FixedClock struct {
	At time.Time
}

// Now returns the fixed instant.
func (c FixedClock) Now() time.Time { return c.At }

// Notification kinds recorded by RecordingNotifier.
const (
	KindConfirmation       = "confirmation"
	KindCancellationNotice = "cancellation_notice"
)

// Notification is one request the notifier received.
type Notification struct {
	Kind        string
	Appointment domain.Appointment
}

// RecordingNotifier records every request. Observe, when set, runs inside each call, so a test can see
// the world as the notifier sees it (e.g. whether the row is already persisted). It should record what
// it sees rather than fail the test, because the service swallows notifier errors (ADR-0005).
// Err, when set, is returned from every call after recording it.
type RecordingNotifier struct {
	Err     error
	Observe func(Notification)

	mu            sync.Mutex
	notifications []Notification
}

func (n *RecordingNotifier) RequestConfirmation(_ context.Context, appointment domain.Appointment) error {
	return n.record(Notification{Kind: KindConfirmation, Appointment: appointment})
}

func (n *RecordingNotifier) RequestCancellationNotice(_ context.Context, appointment domain.Appointment) error {
	return n.record(Notification{Kind: KindCancellationNotice, Appointment: appointment})
}

// Notifications returns a copy of what was recorded, in order.
func (n *RecordingNotifier) Notifications() []Notification {
	n.mu.Lock()
	defer n.mu.Unlock()
	return slices.Clone(n.notifications)
}

func (n *RecordingNotifier) record(notification Notification) error {
	if n.Observe != nil {
		n.Observe(notification)
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.notifications = append(n.notifications, notification)
	return n.Err
}

// LogEntry is one ErrorContext call.
type LogEntry struct {
	Message string
	Args    []any
}

// RecordingLogger records ErrorContext calls. It satisfies application.Logger, like *slog.Logger does.
type RecordingLogger struct {
	mu      sync.Mutex
	entries []LogEntry
}

func (l *RecordingLogger) ErrorContext(_ context.Context, msg string, args ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.entries = append(l.entries, LogEntry{Message: msg, Args: slices.Clone(args)})
}

// Entries returns a copy of what was recorded, in order.
func (l *RecordingLogger) Entries() []LogEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Clone(l.entries)
}
