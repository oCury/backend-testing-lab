import type { NotificationService } from '../../src/application/ports.ts';
import type { Appointment } from '../../src/domain/appointment.ts';

type NotificationKind = 'confirmation' | 'cancellation_notice';

export interface RecordedNotification {
  readonly kind: NotificationKind;
  readonly appointmentId: string;
  // Whatever `observe` returned at the moment of the call (e.g. what the repository held then).
  readonly observedAtCallTime: unknown;
}

export interface RecordingNotifierOptions {
  // Runs INSIDE the call, before it returns: the only way to prove "after persistence" rather than
  // just "called at some point" (docs/testing-strategy.md §3). It records instead of asserting,
  // because the service deliberately swallows notifier errors (BR9) and would hide a failed expect.
  readonly observe?: (appointment: Appointment) => Promise<unknown>;
  readonly failWith?: Error;
}

// Mock: records interactions, because "requested exactly once, after persistence" is an interaction.
export class RecordingNotifier implements NotificationService {
  #calls: readonly RecordedNotification[] = [];
  readonly #options: RecordingNotifierOptions;

  constructor(options: RecordingNotifierOptions = {}) {
    this.#options = options;
  }

  get calls(): readonly RecordedNotification[] {
    return this.#calls;
  }

  callsOf(kind: NotificationKind): readonly RecordedNotification[] {
    return this.#calls.filter((call) => call.kind === kind);
  }

  requestConfirmation(appointment: Appointment): Promise<void> {
    return this.#record('confirmation', appointment);
  }

  requestCancellationNotice(appointment: Appointment): Promise<void> {
    return this.#record('cancellation_notice', appointment);
  }

  async #record(kind: NotificationKind, appointment: Appointment): Promise<void> {
    const observedAtCallTime = this.#options.observe ? await this.#options.observe(appointment) : undefined;
    this.#calls = [...this.#calls, { kind, appointmentId: appointment.id, observedAtCallTime }];
    if (this.#options.failWith) {
      throw this.#options.failWith;
    }
  }
}
