import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Verifies the Bearer JWT from the Authorization header and attaches
 * the current authenticated user to req.user.
 */
export async function authenticate(req, _res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication token is required');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new ApiError(401, 'Authentication token is required');
    }

    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw new ApiError(401, 'Invalid or expired authentication token');
    }

    if (!payload?.sub) {
      throw new ApiError(401, 'Invalid authentication token payload');
    }

    const user = await User.findById(payload.sub);
    if (!user) {
      throw new ApiError(401, 'User account no longer exists');
    }

    req.user = user.toPublicJSON();
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Restricts access to users holding one of the allowed roles.
 * Must be placed after `authenticate`.
 */
export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new ApiError(401, 'Authentication required'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action'));
    }

    return next();
  };
}
