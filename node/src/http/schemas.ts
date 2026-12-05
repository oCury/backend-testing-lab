import { z } from 'zod';
import { HttpProblem } from './http-errors.ts';
import { parseRfc3339 } from './rfc3339.ts';

// 8-4-4-4-12 hexadecimal, any case, any version (behavioral-contract §2). Normalized to lowercase
// so that what is echoed back equals what PostgreSQL returns later.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const uuid = z
  .string()
  .regex(UUID_PATTERN, 'must be a UUID (8-4-4-4-12 hexadecimal digits)')
  .transform((value) => value.toLowerCase());

const rfc3339Instant = z.string().transform((value, context) => {
  const instant = parseRfc3339(value);
  if (instant === null) {
    context.addIssue({ code: 'custom', message: 'must be an RFC 3339 date-time with an offset and at most 3 fractional digits' });
    return z.NEVER;
  }
  return instant;
});

// strictObject: unknown fields, including tenant_id, are rejected (ADR-0003).
export const createAppointmentBody = z.strictObject({
  doctor_id: uuid,
  patient_id: uuid,
  scheduled_at: rfc3339Instant,
});

export const idPathParams = z.object({ id: uuid });

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw HttpProblem.validationFailed(describeIssues(result.error));
  }
  return result.data;
}

function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
}
