import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

export function notFoundHandler(_req, _res, next) {
  next(new ApiError(404, 'Route not found'));
}

// Express requires 4 arguments for error-handling middleware
export function errorHandler(err, _req, res, _next) {
  let statusCode = 500;
  let message = 'Internal server error';
  let details = undefined;

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
    details = err.details;
  } else if (err?.code === 11000) {
    statusCode = 409;
    message = 'A record with this value already exists';
  } else if (err?.name === 'ValidationError') {
    statusCode = 400;
    const errors = Object.values(err.errors || {}).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    message = errors[0]?.message || 'Validation failed';
    details = errors;
  } else if (err?.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid identifier format';
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    message = 'Malformed JSON request body';
  } else if (err?.message === 'Origin not allowed by CORS') {
    statusCode = 403;
    message = 'Origin not allowed by CORS';
  }

  if (statusCode >= 500 && env.nodeEnv !== 'test') {
    console.error('[Error]', err.name || 'Error', err.message);
  }

  const body = { error: message };
  if (details && details.length > 0) {
    body.details = details;
  }

  res.status(statusCode).json(body);
}
