import * as authService from '../services/authService.js';

export async function signup(req, res, next) {
  try {
    const result = await authService.signup(req.body);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export function me(req, res) {
  return res.status(200).json({ user: req.user });
}
