// Domain errors carry no HTTP status or wire code: the HTTP layer maps them in one table (ADR-0010).
export abstract class DomainError extends Error {
  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ScheduledAtNotInFutureError extends DomainError {
  constructor(scheduledAt: Date, now: Date) {
    super(`scheduled_at ${scheduledAt.toISOString()} must be later than ${now.toISOString()}`);
  }
}

export class ScheduledAtNotAlignedError extends DomainError {
  constructor(scheduledAt: Date, slotMinutes: number) {
    super(`scheduled_at ${scheduledAt.toISOString()} is not aligned to the ${String(slotMinutes)}-minute slot grid`);
  }
}

export class InvalidStateTransitionError extends DomainError {
  constructor(from: string, to: string) {
    super(`cannot transition an appointment from ${from} to ${to}`);
  }
}

// Raised by repository adapters only for the unique_active_appointment violation (ADR-0002, ADR-0010).
export class SlotUnavailableError extends DomainError {
  constructor() {
    super('the doctor already has an active appointment in this slot');
  }
}

// Also returned for another tenant's appointment: the two cases are indistinguishable by design (BR7).
export class AppointmentNotFoundError extends DomainError {
  constructor() {
    super('appointment not found');
  }
}
