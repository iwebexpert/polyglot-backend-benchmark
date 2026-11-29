import type { ErrorModel } from '@mortgage-lab/contracts';
import type { ZodError } from 'zod';

/** Error messages by form field; `form` holds errors that belong to no single field. */
export type FieldErrors<F extends string> = Partial<Record<F | 'form', string>>;

/**
 * The SDK throws the parsed RFC 9457 body for non-2xx responses. Anything else
 * (network failure, a request rejected by the SDK's own Zod check) is not one.
 */
export function problemOf(error: unknown): ErrorModel | undefined {
  return typeof error === 'object' && error !== null && 'status' in error && 'title' in error
    ? (error as ErrorModel)
    : undefined;
}

/** Maps API error locations (`body.downPayment`) to form fields. */
export function serverErrors<F extends string>(error: unknown, fields: readonly F[]): FieldErrors<F> {
  const result: FieldErrors<F> = {};
  if (!error) return result;
  const problem = problemOf(error);
  if (!problem) {
    result.form = 'The API is unreachable. Is the backend running?';
    return result;
  }

  for (const { location = '', message } of problem.errors ?? []) {
    const field = location.replace(/^body\.?/, '') as F;
    result[fields.includes(field) ? field : 'form'] ??= message;
  }
  if (Object.keys(result).length === 0) result.form = problem.detail ?? problem.title;
  return result;
}

/** Maps Zod issues to form fields, keeping the first message per field. */
export function zodErrors<F extends string>(error: ZodError): FieldErrors<F> {
  const result: FieldErrors<F> = {};
  for (const issue of error.issues) {
    const field = (issue.path[0]?.toString() ?? 'form') as F | 'form';
    // Generated schemas carry the regex, not a human message for it.
    const message = issue.code === 'invalid_format' && issue.format === 'regex' ? 'Invalid number format' : issue.message;
    result[field] ??= message;
  }
  return result;
}
