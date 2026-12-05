// Package notify holds the application.NotificationService adapters.
package notify

import (
	"context"

	"github.com/andrecury/backend-testing-lab/go/internal/domain"
)

// InfoLogger is the one log call the notifier makes; *slog.Logger satisfies it.
type InfoLogger interface {
	InfoContext(ctx context.Context, msg string, args ...any)
}

// timestampLayout matches the API's timestamps: UTC, always milliseconds.
const timestampLayout = "2006-01-02T15:04:05.000Z07:00"

// LoggingNotifier stands in for email delivery (spec §8.3): it only records that a message was
// requested. Message and field names match the Node server (behavioral-contract §1.1).
type LoggingNotifier struct {
	logger InfoLogger
}

// NewLoggingNotifier returns a notifier that logs to logger.
func NewLoggingNotifier(logger InfoLogger) *LoggingNotifier { return &LoggingNotifier{logger: logger} }

// RequestConfirmation logs a confirmation request.
func (n *LoggingNotifier) RequestConfirmation(ctx context.Context, appointment domain.Appointment) error {
	n.log(ctx, "confirmation", appointment)
	return nil
}

// RequestCancellationNotice logs a cancellation-notice request.
func (n *LoggingNotifier) RequestCancellationNotice(ctx context.Context, appointment domain.Appointment) error {
	n.log(ctx, "cancellation_notice", appointment)
	return nil
}

func (n *LoggingNotifier) log(ctx context.Context, notification string, appointment domain.Appointment) {
	n.logger.InfoContext(ctx, notification+" requested (email stand-in: logged, not sent)",
		"notification", notification,
		"appointmentId", string(appointment.ID()),
		"tenantId", string(appointment.TenantID()),
		"doctorId", string(appointment.DoctorID()),
		"patientId", string(appointment.PatientID()),
		"scheduledAt", appointment.ScheduledAt().UTC().Format(timestampLayout),
	)
}
