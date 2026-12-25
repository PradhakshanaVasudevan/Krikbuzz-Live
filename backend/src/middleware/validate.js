import { ApiError } from '../utils/ApiError.js';

/**
 * Validates req.body against a Zod v4 schema.
 * Replaces req.body with sanitized parsed output (stripping unknown fields).
 */
export function validate(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));
      return next(new ApiError(400, details[0]?.message || 'Validation failed', details));
    }

    req.body = result.data;
    return next();
  };
}
