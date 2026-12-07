/**
 * Runtime contract checking: every JSON response is validated against the OpenAPI operation it
 * belongs to. Enabled by the test suite (`createApp({ validateResponses: true })`), so every
 * existing test is also a contract test. A response is a violation when:
 *
 * - its status is not documented for the operation,
 * - its body does not match the documented schema (all response schemas are strict), or
 * - it is an error whose code the operation does not document for that status.
 *
 * A violation replaces the response with a 500 that names the problem, so the triggering test fails.
 */
import type { RequestHandler } from 'express';
import { ERROR_STATUS, type ErrorCode } from '../errors.ts';
import { OPERATIONS } from './openapi.ts';
import { ErrorResponseSchema } from './responses.ts';

/**
 * Check one response against the documented contract.
 *
 * Requests that don't match any documented operation (unknown routes, or failures before routing
 * such as invalid JSON) must still return the standard error envelope, with the status that their
 * error code maps to.
 *
 * @param method - Upper-case HTTP method of the request.
 * @param pathname - Request path without the query string.
 * @param status - HTTP status about to be sent.
 * @param body - JSON body about to be sent.
 * @returns A human-readable description of the violation, or `null` when the response conforms.
 */
export function findViolation(method: string, pathname: string, status: number, body: unknown): string | null {
  const op = OPERATIONS.find((o) => o.method === method && o.matcher.test(pathname));

  if (!op) {
    // Unmatched routes (404 NOT_FOUND) and pre-routing failures (e.g. INVALID_JSON) still use the
    // standard error envelope with the code's own status.
    const parsed = ErrorResponseSchema.safeParse(body);
    if (!parsed.success) return `undocumented route ${method} ${pathname} returned a non-error body`;
    const code = parsed.data.error.code;
    return ERROR_STATUS[code] === status ? null : `${code} returned with status ${status}, expected ${ERROR_STATUS[code]}`;
  }

  const where = `${method} ${op.path} → ${status}`;
  if (!op.responses.has(status)) return `${where} is not a documented status`;
  const schema = op.responses.get(status);
  if (!schema) return null;

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    return `${where} body does not match its schema: ${issues}`;
  }

  if (status >= 400) {
    const code = (body as { error: { code: ErrorCode } }).error.code;
    if (!op.errorCodes.get(status)?.has(code)) return `${where} returned undocumented error code ${code}`;
  }
  return null;
}

/**
 * Express middleware that wraps `res.json` to check every JSON response with {@link findViolation}.
 * Enabled in tests only (`createApp({ validateResponses: true })`). Production doesn't pay for it.
 *
 * @returns The middleware. Mount it before all routes.
 */
export function validateResponses(): RequestHandler {
  return (req, res, next) => {
    const send = res.json.bind(res);
    /**
     * Check the body against the contract, then send it. A violation is logged and the response
     * is replaced with a 500 naming the violation.
     *
     * @param body - The JSON body the route wanted to send.
     * @returns The Express response (for chaining), as `res.json` does.
     */
    res.json = (body: unknown) => {
      const violation = findViolation(req.method, req.originalUrl.split('?')[0] ?? '', res.statusCode, body);
      if (!violation) return send(body);
      console.error(`OpenAPI contract violation: ${violation}`);
      res.status(500);
      return send({ error: { code: 'INTERNAL_ERROR', message: `OpenAPI contract violation: ${violation}` } });
    };
    next();
  };
}
