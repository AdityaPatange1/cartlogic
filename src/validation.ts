import type { z } from 'zod';
import { AppError } from './errors.ts';

export { MAX_LINE_QUANTITY } from './api/requests.ts';

function allowedFields(schema: z.ZodType): string[] | undefined {
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape) : undefined;
}

/** Translate the first Zod issue into the API's VALIDATION_ERROR contract. All issues go in `details.issues`. */
function toValidationError(error: z.ZodError, schema: z.ZodType): AppError {
  const issues = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  const first = error.issues[0];

  if (first?.code === 'unrecognized_keys') {
    return new AppError('VALIDATION_ERROR', `Unknown field(s): ${first.keys.join(', ')}`, {
      field: first.keys[0],
      unknownFields: first.keys,
      allowedFields: allowedFields(schema),
      issues,
    });
  }
  if (first?.code === 'invalid_type' && first.path.length === 0) {
    return new AppError('VALIDATION_ERROR', 'Request body must be a JSON object', { field: null, issues });
  }
  const field = first && first.path.length > 0 ? first.path.join('.') : null;
  return new AppError('VALIDATION_ERROR', first?.message ?? 'Invalid request body', { field, issues });
}

/**
 * Validate a JSON request body against its Zod schema (the same schema that documents it in the
 * OpenAPI spec) and return the parsed value. With `optional`, a missing body is treated as `{}`.
 */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown, { optional = false } = {}): z.output<S> {
  const input = body === undefined && optional ? {} : body;
  const result = schema.safeParse(input);
  if (!result.success) throw toValidationError(result.error, schema);
  return result.data;
}
