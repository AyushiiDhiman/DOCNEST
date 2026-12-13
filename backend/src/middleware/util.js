import jwt from 'jsonwebtoken';
import { ZodError } from 'zod';
import { config } from '../config.js';

export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export function requireAuth(req, res, next) {
  const h = req.get('authorization') || '';
  if (!h.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in to continue.' });
  try {
    req.userId = jwt.verify(h.slice(7), config.jwtSecret, { algorithms: ['HS256'] }).sub;
    next();
  } catch {
    res.status(401).json({ error: 'Your session has expired. Sign in again.' });
  }
}

export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err instanceof ZodError) {
    const i = err.issues[0];
    return res.status(400).json({ error: `${i.path.join('.') || 'request'}: ${i.message}` });
  }
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That file is larger than 10 MB.' });
  if (err.name === 'MulterError') return res.status(400).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.' });
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Try again.' });
}

export const clientIp = (req) => req.ip || '';
export const INTEGRITY_MSG = 'Integrity check failed: this file no longer matches its recorded fingerprint, so DocNest will not serve it.';
