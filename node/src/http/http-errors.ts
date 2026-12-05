import { HttpStatus } from './http-status.ts';

// Errors raised by the HTTP boundary itself, before the domain is involved (behavioral-contract §5).
export const HttpErrorCode = {
  MalformedRequest: 'MALFORMED_REQUEST',
  ValidationFailed: 'VALIDATION_FAILED',
  Unauthenticated: 'UNAUTHENTICATED',
} as const;

export type HttpErrorCode = (typeof HttpErrorCode)[keyof typeof HttpErrorCode];


export class HttpProblem extends Error {
  readonly status: number;
  readonly code: HttpErrorCode;

  private constructor(status: number, code: HttpErrorCode, message: string) {
    super(message);
    this.name = 'HttpProblem';
    this.status = status;
    this.code = code;
  }

  static unauthenticated(): HttpProblem {
    return new HttpProblem(HttpStatus.Unauthorized, HttpErrorCode.Unauthenticated, 'a valid bearer token is required');
  }

  static malformedRequest(message: string): HttpProblem {
    return new HttpProblem(HttpStatus.BadRequest, HttpErrorCode.MalformedRequest, message);
  }

  static validationFailed(message: string): HttpProblem {
    return new HttpProblem(HttpStatus.BadRequest, HttpErrorCode.ValidationFailed, message);
  }
}
