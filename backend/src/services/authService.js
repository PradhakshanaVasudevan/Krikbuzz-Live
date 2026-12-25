import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';

function signToken(user) {
  if (!env.jwtSecret) {
    throw new ApiError(500, 'Authentication service is not configured');
  }

  return jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

export async function signup({ name, email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail }).lean();

  if (existing) {
    throw new ApiError(409, 'An account with this email already exists');
  }

  try {
    // Defense in depth: public signup always forces role to 'fan'
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: 'fan',
    });

    const publicUser = user.toPublicJSON();
    const token = signToken(publicUser);
    return { token, user: publicUser };
  } catch (err) {
    if (err?.code === 11000) {
      throw new ApiError(409, 'An account with this email already exists');
    }
    throw err;
  }
}

export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+password');

  if (!user) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const publicUser = user.toPublicJSON();
  const token = signToken(publicUser);
  return { token, user: publicUser };
}
