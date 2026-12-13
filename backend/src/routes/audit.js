import { Router } from 'express';
import { query } from '../db.js';
import { ah } from '../middleware/util.js';
import { verifyChain } from '../services/chain.js';
import { rowToEntry } from '../services/audit.js';

const r = Router();

r.get('/', ah(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const { rows } = await query('select * from audit_log where user_id = $1 order by seq desc limit $2', [req.userId, limit]);
  res.json({ entries: rows.map(rowToEntry).map(({ user, ...e }) => e) });
}));

r.get('/verify', ah(async (req, res) => {
  const { rows } = await query('select * from audit_log where user_id = $1 order by seq', [req.userId]);
  res.json(verifyChain(rows.map(rowToEntry)));
}));

export default r;
