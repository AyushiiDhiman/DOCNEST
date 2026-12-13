import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { config } from '../config.js';
import { ah, httpError, requireAuth, clientIp } from '../middleware/util.js';
import { auditIn, audit } from '../services/audit.js';

const r = Router();
r.use(rateLimit({ windowMs: 15 * 60_000, limit: Number(process.env.AUTH_RATE_LIMIT) || 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Wait a few minutes and try again.' } }));

const creds = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(10, 'must be at least 10 characters').max(128),
  name: z.string().trim().max(100).optional(),
});
const DUMMY = bcrypt.hashSync('not-a-real-password', 12); // equalises timing for unknown emails
const sign = (u) => jwt.sign({ sub: u.id }, config.jwtSecret, { algorithm: 'HS256', expiresIn: '12h' });
const out = (u) => ({ id: u.id, email: u.email, name: u.name });

r.post('/register', ah(async (req, res) => {
  const b = creds.parse(req.body);
  const hash = await bcrypt.hash(b.password, 12);
  let user;
  try {
    user = await tx(async (c) => {
      const { rows } = await c.query('insert into users (email, name, password_hash) values ($1,$2,$3) returning id, email, name', [b.email, b.name || '', hash]);
      await auditIn(c, rows[0].id, 'register', { targetType: 'user', targetId: rows[0].id, ip: clientIp(req) });
      return rows[0];
    });
  } catch (e) {
    if (e.code === '23505') throw httpError(409, 'An account with this email already exists.');
    throw e;
  }
  res.status(201).json({ token: sign(user), user: out(user) });
}));

r.post('/login', ah(async (req, res) => {
  const b = creds.pick({ email: true, password: true }).parse(req.body);
  const { rows } = await query('select id, email, name, password_hash from users where lower(email) = $1', [b.email]);
  const u = rows[0];
  const ok = await bcrypt.compare(b.password, u ? u.password_hash : DUMMY);
  if (!u || !ok) {
    if (u) await audit(u.id, 'login_failed', { targetType: 'user', targetId: u.id, ip: clientIp(req) });
    throw httpError(401, 'Email or password is incorrect.');
  }
  await audit(u.id, 'login', { targetType: 'user', targetId: u.id, ip: clientIp(req) });
  res.json({ token: sign(u), user: out(u) });
}));

r.get('/me', requireAuth, ah(async (req, res) => {
  const { rows } = await query('select id, email, name from users where id = $1', [req.userId]);
  if (!rows[0]) throw httpError(401, 'Sign in again.');
  res.json({ user: out(rows[0]) });
}));

export default r;
