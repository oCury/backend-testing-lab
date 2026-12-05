// Uniform response envelope (ADR-0010): exactly one of data / error is non-null.
export interface ErrorBody {
  readonly code: string;
  readonly message: string;
}

export interface SuccessEnvelope<T> {
  readonly success: true;
  readonly data: T;
  readonly error: null;
}

export interface FailureEnvelope {
  readonly success: false;
  readonly data: null;
  readonly error: ErrorBody;
}

export function success<T>(data: T): SuccessEnvelope<T> {
  return { success: true, data, error: null };
}

export function failure(code: string, message: string): FailureEnvelope {
  return { success: false, data: null, error: { code, message } };
}
