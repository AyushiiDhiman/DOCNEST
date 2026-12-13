import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { pool, query, tx, isUuid } from '../db.js';
import { ah, httpError, clientIp, INTEGRITY_MSG } from '../middleware/util.js';
import { sha256 } from '../services/crypto.js';
import { open, EXT } from '../services/vault.js';
import { auditIn } from '../services/audit.js';
import { FILE_COLS, recOf } from '../services/docs.js';

const r = Router();
r.use(rateLimit({ windowMs: 60_000, limit: Number(process.env.PUBLIC_RATE_LIMIT) || 60, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Slow down.' } }));

async function resolve(token) {
  const { rows } = await query('select id, owner_id, purpose, permission, expires_at, revoked from share_links where token_hash = $1', [sha256(String(token))]);
  const link = rows[0];
  if (!link) throw httpError(404, 'This link is not valid.');
  if (link.revoked || link.expires_at < new Date()) throw httpError(410, 'This link has expired or was revoked by its owner.');
  return link;
}

async function record(link, action, docId, req) {
  await tx(async (c) => {
    await c.query('insert into share_access_log (share_id, ip, action, document_id) values ($1,$2,$3,$4)', [link.id, clientIp(req), action, docId || null]);
    if (action === 'open') await c.query('update share_links set access_count = access_count + 1 where id = $1', [link.id]);
    await auditIn(c, link.owner_id, `share_${action}`, { targetType: 'share', targetId: link.id, meta: docId ? { docId: String(docId) } : {}, ip: clientIp(req) });
  });
}

r.get('/shares/:token', ah(async (req, res) => {
  const link = await resolve(req.params.token);
  const [docs, owner] = await Promise.all([
    query('select d.id, d.name, d.doc_type, d.mime_type, d.size from share_link_docs l join documents d on d.id = l.document_id where l.share_id = $1 and d.owner_id = $2 order by d.name', [link.id, link.owner_id]),
    query('select name from users where id = $1', [link.owner_id]),
  ]);
  await record(link, 'open', null, req);
  res.json({
    purpose: link.purpose, owner: owner.rows[0]?.name || 'A DocNest user', permission: link.permission, expiresAt: link.expires_at,
    documents: docs.rows.map((d) => ({ _id: d.id, name: d.name, docType: d.doc_type, mimeType: d.mime_type, size: d.size })),
  });
}));

r.get('/shares/:token/files/:docId', ah(async (req, res) => {
  const link = await resolve(req.params.token);
  if (!isUuid(req.params.docId)) throw httpError(404, 'That document is not part of this link.');
  const { rows } = await query(
    `select d.id, d.name, d.mime_type, ${FILE_COLS.split(', ').map((c) => `d.${c}`).join(', ')}
       from share_link_docs l join documents d on d.id = l.document_id
      where l.share_id = $1 and d.id = $2 and d.owner_id = $3`,
    [link.id, req.params.docId, link.owner_id],
  );
  const doc = rows[0];
  if (!doc) throw httpError(404, 'That document is not part of this link.');
  const { plain, ok } = await open(recOf(doc));
  if (!ok) throw httpError(409, INTEGRITY_MSG);
  const download = req.query.download === '1' && link.permission === 'download';
  await record(link, download ? 'download' : 'view', doc.id, req);
  res.set({
    'Content-Type': doc.mime_type,
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(`${doc.name}.${EXT[doc.mime_type]}`)}`,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'private, no-store',
  }).send(plain);
}));

export default r;
