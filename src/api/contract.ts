/**
 * Test-time check that every JSON response matches the OpenAPI contract: a documented status,
 * a body matching the schema, and an error code the endpoint lists. A mismatch becomes a 500
 * so the test fails.
 */
import type { RequestHandler } from "express";
import { ERROR_STATUS, type ErrorCode } from "../errors.ts";
import { OPERATIONS } from "./openapi.ts";
import { ErrorResponseSchema } from "./responses.ts";

/**
 * Check one response against the contract. Unknown routes must still use the error envelope.
 *
 * @param method - HTTP method.
 * @param pathname - Path without the query string.
 * @param status - Status being sent.
 * @param body - Body being sent.
 * @returns What's wrong, or null if it conforms.
 */
export function findViolation(
  method: string,
  pathname: string,
  status: number,
  body: unknown,
): string | null {
  const op = OPERATIONS.find(
    (o) => o.method === method && o.matcher.test(pathname),
  );

  if (!op) {
    // Unmatched routes (404 NOT_FOUND) and pre-routing failures (e.g. INVALID_JSON) still use the
    // standard error envelope with the code's own status.
    const parsed = ErrorResponseSchema.safeParse(body);
    if (!parsed.success)
      return `undocumented route ${method} ${pathname} returned a non-error body`;
    const code = parsed.data.error.code;
    return ERROR_STATUS[code] === status
      ? null
      : `${code} returned with status ${status}, expected ${ERROR_STATUS[code]}`;
  }

  const where = `${method} ${op.path} → ${status}`;
  if (!op.responses.has(status)) return `${where} is not a documented status`;
  const schema = op.responses.get(status);
  if (!schema) return null;

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    return `${where} body does not match its schema: ${issues}`;
  }

  if (status >= 400) {
    const code = (body as { error: { code: ErrorCode } }).error.code;
    if (!op.errorCodes.get(status)?.has(code))
      return `${where} returned undocumented error code ${code}`;
  }
  return null;
}

/**
 * Middleware that checks every `res.json` call. Tests only.
 *
 * @returns The middleware.
 */
export function validateResponses(): RequestHandler {
  return (req, res, next) => {
    const send = res.json.bind(res);
    /**
     * Check, then send. A violation is logged and replaced with a 500.
     *
     * @param body - The JSON body.
     * @returns The response.
     */
    res.json = (body: unknown) => {
      const violation = findViolation(
        req.method,
        req.originalUrl.split("?")[0] ?? "",
        res.statusCode,
        body,
      );
      if (!violation) return send(body);
      console.error(`OpenAPI contract violation: ${violation}`);
      res.status(500);
      return send({
        error: {
          code: "INTERNAL_ERROR",
          message: `OpenAPI contract violation: ${violation}`,
        },
      });
    };
    next();
  };
}
