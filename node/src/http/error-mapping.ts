import {
  AppointmentNotFoundError,
  type DomainError,
  InvalidStateTransitionError,
  ScheduledAtNotAlignedError,
  ScheduledAtNotInFutureError,
  SlotUnavailableError,
} from '../domain/errors.ts';
import { HttpErrorCode, HttpProblem } from './http-errors.ts';
import { HttpStatus } from './http-status.ts';

export interface MappedError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

interface DomainErrorMapping {
  readonly type: DomainErrorClass;
  readonly status: number;
  readonly code: string;
  // Fixed text: the response must not vary with anything the caller cannot already see (BR7).
  readonly message: string;
}

// The ONE table from domain errors to status + stable code (ADR-0010, behavioral-contract §5).
const DOMAIN_ERROR_TABLE: readonly DomainErrorMapping[] = [
  {
    type: ScheduledAtNotInFutureError,
    status: HttpStatus.BadRequest,
    code: 'SCHEDULED_AT_NOT_IN_FUTURE',
    message: 'scheduled_at must be later than the current time',
  },
  {
    type: ScheduledAtNotAlignedError,
    status: HttpStatus.BadRequest,
    code: 'SCHEDULED_AT_NOT_ALIGNED',
    message: 'scheduled_at must be on the 15-minute slot grid (minutes 00, 15, 30 or 45, zero seconds)',
  },
  { type: AppointmentNotFoundError, status: HttpStatus.NotFound, code: 'APPOINTMENT_NOT_FOUND', message: 'appointment not found' },
  {
    type: SlotUnavailableError,
    status: HttpStatus.Conflict,
    code: 'SLOT_UNAVAILABLE',
    message: 'the doctor already has an active appointment in this slot',
  },
  {
    type: InvalidStateTransitionError,
    status: HttpStatus.Conflict,
    code: 'INVALID_STATE_TRANSITION',
    message: 'only a scheduled appointment can be cancelled',
  },
];

// Fastify's own body-reading errors (too large, bad Content-Length, …) share this code prefix.
const FASTIFY_BODY_ERROR_PREFIX = 'FST_ERR_CTP_';

export function mapKnownError(error: unknown): MappedError | null {
  if (error instanceof HttpProblem) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (isFastifyBodyError(error)) {
    return { status: HttpStatus.BadRequest, code: HttpErrorCode.MalformedRequest, message: 'the request body could not be read' };
  }
  const mapping = DOMAIN_ERROR_TABLE.find((entry) => error instanceof entry.type);
  return mapping ? { status: mapping.status, code: mapping.code, message: mapping.message } : null;
}

// Anything not in the table: a generic answer for the client, full details for the log only.
export const INTERNAL_ERROR: MappedError = {
  status: HttpStatus.InternalServerError,
  code: 'INTERNAL_ERROR',
  message: 'an unexpected error occurred',
};

function isFastifyBodyError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith(FASTIFY_BODY_ERROR_PREFIX);
}
