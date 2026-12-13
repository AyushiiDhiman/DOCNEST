import { tx } from '../db.js';
import { entryHash } from './chain.js';

// Appends to a user's chain inside the caller's transaction, so the log entry
// and the action it records commit or roll back together. A per-user advisory
// lock keeps the chain ordered even with several server processes.
export async function auditIn(c, userId, action, { targetType = '', targetId = '', meta = {}, ip = '' } = {}) {
  await c.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [String(userId)]);
  const { rows } = await c.query('select seq, hash from audit_log where user_id = $1 order by seq desc limit 1', [userId]);
  const last = rows[0];
  const e = {
    user: userId,
    seq: (last?.seq || 0) + 1,
    action,
    targetType,
    targetId: String(targetId || ''),
    meta: JSON.parse(JSON.stringify({ ...meta, ip })), // same shape that jsonb will return
    ts: new Date(),
    prevHash: last?.hash || '',
  };
  e.hash = entryHash(e);
  await c.query(
    'insert into audit_log (user_id, seq, action, target_type, target_id, meta, ts, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [userId, e.seq, action, e.targetType, e.targetId, e.meta, e.ts, e.prevHash, e.hash],
  );
}

export const audit = (userId, action, opts) => tx((c) => auditIn(c, userId, action, opts));

export const rowToEntry = (r) => ({
  user: r.user_id, seq: r.seq, action: r.action, targetType: r.target_type, targetId: r.target_id,
  meta: r.meta, ts: r.ts, prevHash: r.prev_hash, hash: r.hash,
});
