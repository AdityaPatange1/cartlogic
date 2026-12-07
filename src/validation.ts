/**
 * Request body validation, reporting failures in the API's error format.
 */
import type { z } from "zod";
import { AppError } from "./errors.ts";

export { MAX_LINE_QUANTITY } from "./api/requests.ts";

/**
 * The fields an object schema accepts.
 *
 * @param schema - Body schema.
 * @returns Field names, or undefined for non-object schemas.
 */
function allowedFields(schema: z.ZodType): string[] | undefined {
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape) : undefined;
}

/**
 * Turn a Zod failure into a `VALIDATION_ERROR`. The first issue sets the message and
 * `details.field`; every issue is listed in `details.issues`.
 *
 * @param error - The Zod error.
 * @param schema - The schema that rejected the body.
 * @returns The error to throw.
 */
function toValidationError(error: z.ZodError, schema: z.ZodType): AppError {
  const issues = error.issues.map((i) => ({
    path: i.path.join("."),
    message: i.message,
  }));
  const first = error.issues[0];

  if (first?.code === "unrecognized_keys") {
    return new AppError(
      "VALIDATION_ERROR",
      `Unknown field(s): ${first.keys.join(", ")}`,
      {
        field: first.keys[0],
        unknownFields: first.keys,
        allowedFields: allowedFields(schema),
        issues,
      },
    );
  }
  if (first?.code === "invalid_type" && first.path.length === 0) {
    return new AppError(
      "VALIDATION_ERROR",
      "Request body must be a JSON object",
      { field: null, issues },
    );
  }
  const field = first && first.path.length > 0 ? first.path.join(".") : null;
  return new AppError(
    "VALIDATION_ERROR",
    first?.message ?? "Invalid request body",
    { field, issues },
  );
}

/**
 * Validate a request body against its schema and return the typed result.
 *
 * @param schema - Body schema from `src/api/requests.ts`.
 * @param body - `req.body` (undefined when nothing was sent).
 * @param options - Options.
 * @param options.optional - Treat a missing body as `{}`.
 * @returns The validated body.
 * @throws AppError VALIDATION_ERROR (400), including for unknown fields.
 */
export function parseBody<S extends z.ZodType>(
  schema: S,
  body: unknown,
  { optional = false } = {},
): z.output<S> {
  const input = body === undefined && optional ? {} : body;
  const result = schema.safeParse(input);
  if (!result.success) throw toValidationError(result.error, schema);
  return result.data;
}
