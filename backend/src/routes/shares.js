import { Router } from 'express';
import { z } from 'zod';
import { pool, query, tx, isUuid } from '../db.js';
import { ah, httpError, clientIp } from '../middleware/util.js';
import { randomToken, sha256 } from '../services/crypto.js';
import { config } from '../config.js';
import { auditIn } from '../services/audit.js';

const r = Router();
const create = z.object({
  docIds: z.array(z.string()).min(1).max(20),
  purpose: z.string().trim().min(3, 'say what this is for').max(200),
  permission: z.enum(['view', 'download']).default('view'),
  expiresInHours: z.number().int().min(1).max(720).default(72),
});

r.post('/', ah(async (req, res) => {
  const b = create.parse(req.body);
  const ids = [...new Set(b.docIds)];
  if (!ids.every(isUuid)) throw httpError(404, 'One or more documents were not found.');
  const token = randomToken();
  const link = await tx(async (c) => {
    const { rows: owned } = await c.query('select id from documents where owner_id = $1 and id = any($2)', [req.userId, ids]);
    if (owned.length !== ids.length) throw httpError(404, 'One or more documents were not found.');
    const { rows } = await c.query(
      "insert into share_links (owner_id, token_hash, purpose, permission, expires_at) values ($1,$2,$3,$4, now() + make_interval(hours => $5)) returning id, expires_at",
      [req.userId, sha256(token), b.purpose, b.permission, b.expiresInHours],
    );
    for (const id of ids) await c.query('insert into share_link_docs (share_id, document_id) values ($1,$2)', [rows[0].id, id]);
    await auditIn(c, req.userId, 'share_create', { targetType: 'share', targetId: rows[0].id, meta: { docs: ids.length, permission: b.permission, expiresAt: rows[0].expires_at }, ip: clientIp(req) });
    return rows[0];
  });
  // The token is shown once. Only its hash is stored, so it cannot be recovered later.
  res.status(201).json({ id: link.id, url: `${config.clientOrigin}/s/${token}`, expiresAt: link.expires_at });
}));

r.get('/', ah(async (req, res) => {
  const { rows } = await query(
    `select s.id, s.purpose, s.permission, s.expires_at, s.revoked, s.access_count, s.created_at,
            coalesce(json_agg(json_build_object('id', d.id, 'name', d.name) order by d.name) filter (where d.id is not null), '[]') as docs
       from share_links s
       left join share_link_docs l on l.share_id = s.id
       left join documents d on d.id = l.document_id
      where s.owner_id = $1 group by s.id order by s.created_at desc`,
    [req.userId],
  );
  const now = new Date();
  res.json({
    shares: rows.map((s) => ({
      _id: s.id, purpose: s.purpose, permission: s.permission, expiresAt: s.expires_at, revoked: s.revoked, accessCount: s.access_count, createdAt: s.created_at,
      docs: s.docs, status: s.revoked ? 'revoked' : s.expires_at < now ? 'expired' : 'active',
    })),
  });
}));

async function ownedShare(db, id, owner, { lock = false } = {}) {
  if (!isUuid(id)) throw httpError(404, 'Not found.');
  const { rows } = await db.query(`select id from share_links where id = $1 and owner_id = $2${lock ? ' for update' : ''}`, [id, owner]);
  if (!rows[0]) throw httpError(404, 'Not found.');
  return rows[0];
}

r.get('/:id/log', ah(async (req, res) => {
  const s = await ownedShare(pool, req.params.id, req.userId);
  const { rows } = await query('select at, ip, action, document_id from share_access_log where share_id = $1 order by at desc, id desc limit 200', [s.id]);
  res.json({ log: rows.map((l) => ({ at: l.at, ip: l.ip, action: l.action, docId: l.document_id || '' })) });
}));

r.delete('/:id', ah(async (req, res) => {
  await tx(async (c) => {
    const s = await ownedShare(c, req.params.id, req.userId, { lock: true });
    await c.query('update share_links set revoked = true where id = $1', [s.id]);
    await auditIn(c, req.userId, 'share_revoke', { targetType: 'share', targetId: s.id, ip: clientIp(req) });
  });
  res.status(204).end();
}));

export default r;
