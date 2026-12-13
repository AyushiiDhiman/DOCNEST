import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { pool, query, tx, isUuid } from '../db.js';
import { ah, httpError, clientIp, INTEGRITY_MSG } from '../middleware/util.js';
import { isExpired } from '../services/gapcheck.js';
import { open } from '../services/vault.js';
import { exportItem, mergeToPdf } from '../services/exporter.js';
import { auditIn } from '../services/audit.js';
import { loadBundles, gapDocs } from '../services/bundles.js';
import { ownedDoc, FILE_COLS, recOf } from '../services/docs.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const templates = load('templates.json');
const profiles = load('profiles.json');
const r = Router();

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'file';
const dateOrNull = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').refine((s) => new Date(s).toISOString().slice(0, 10) === s, 'not a real date').nullable();

async function ownedBundle(db, id, owner, { lock = false } = {}) {
  if (!isUuid(id)) throw httpError(404, 'Not found.');
  const { rows } = await db.query(`select id, name from bundles where id = $1 and owner_id = $2${lock ? ' for update' : ''}`, [id, owner]);
  if (!rows[0]) throw httpError(404, 'Not found.');
  return rows[0];
}
const one = async (db, id, owner) => (await loadBundles(db, owner, id))[0];

r.get('/templates', (req, res) => res.json({ templates, profiles }));

r.get('/', ah(async (req, res) => res.json({ bundles: await loadBundles(pool, req.userId) })));

const create = z.object({
  templateId: z.string(),
  name: z.string().trim().min(1).max(120).optional(),
  deadline: dateOrNull.optional(),
  items: z.array(z.object({ label: z.string().trim().min(1).max(80), docTypes: z.array(z.string()).max(5).default([]), profile: z.string().default('original') })).max(30).optional(),
});

r.post('/', ah(async (req, res) => {
  const b = create.parse(req.body);
  let items, name;
  if (b.templateId === 'custom') {
    if (!b.items?.length) throw httpError(400, 'Add at least one item to a custom checklist.');
    if (b.items.some((i) => !profiles[i.profile])) throw httpError(400, 'Unknown format in a checklist item.');
    items = b.items.map((it, i) => ({ key: `${slug(it.label)}-${i}`, ...it }));
    name = b.name || 'Custom checklist';
  } else {
    const t = templates.find((x) => x.id === b.templateId);
    if (!t) throw httpError(400, 'Unknown template.');
    items = t.items.map((it) => ({ ...it }));
    name = b.name || t.name;
  }
  const id = await tx(async (c) => {
    const { rows } = await c.query('insert into bundles (owner_id, name, template_id, deadline) values ($1,$2,$3,$4) returning id', [req.userId, name, b.templateId, b.deadline || null]);
    for (const [pos, it] of items.entries()) {
      await c.query('insert into bundle_items (bundle_id, key, position, label, doc_types, profile) values ($1,$2,$3,$4,$5,$6)', [rows[0].id, it.key, pos, it.label, it.docTypes, it.profile]);
    }
    await auditIn(c, req.userId, 'bundle_create', { targetType: 'bundle', targetId: rows[0].id, ip: clientIp(req) });
    return rows[0].id;
  });
  res.status(201).json({ bundle: await one(pool, id, req.userId) });
}));

r.get('/:id', ah(async (req, res) => {
  const b = await ownedBundle(pool, req.params.id, req.userId);
  res.json({ bundle: await one(pool, b.id, req.userId) });
}));

r.patch('/:id', ah(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(120).optional(), deadline: dateOrNull.optional() }).parse(req.body);
  const cur = await ownedBundle(pool, req.params.id, req.userId);
  await query('update bundles set name = coalesce($2, name), deadline = case when $3::boolean then $4::date else deadline end, updated_at = now() where id = $1', [cur.id, b.name ?? null, 'deadline' in b, b.deadline ?? null]);
  res.json({ bundle: await one(pool, cur.id, req.userId) });
}));

r.delete('/:id', ah(async (req, res) => {
  await tx(async (c) => {
    const cur = await ownedBundle(c, req.params.id, req.userId, { lock: true });
    await c.query('delete from bundles where id = $1', [cur.id]);
    await auditIn(c, req.userId, 'bundle_delete', { targetType: 'bundle', targetId: cur.id, ip: clientIp(req) });
  });
  res.status(204).end();
}));

r.put('/:id/items/:key', ah(async (req, res) => {
  const b = z.object({ documentId: z.string().nullable().optional(), profile: z.string().optional() }).parse(req.body);
  const cur = await ownedBundle(pool, req.params.id, req.userId);
  await tx(async (c) => {
    const { rows } = await c.query('select key from bundle_items where bundle_id = $1 and key = $2 for update', [cur.id, req.params.key]);
    if (!rows[0]) throw httpError(404, 'No such checklist item.');
    if (b.profile) {
      if (!profiles[b.profile]) throw httpError(400, 'Unknown format.');
      await c.query('update bundle_items set profile = $3 where bundle_id = $1 and key = $2', [cur.id, req.params.key, b.profile]);
    }
    if ('documentId' in b) {
      if (b.documentId) await ownedDoc(c, b.documentId, req.userId, 'id');
      await c.query('update bundle_items set document_id = $3 where bundle_id = $1 and key = $2', [cur.id, req.params.key, b.documentId || null]);
    }
    await c.query('update bundles set updated_at = now() where id = $1', [cur.id]);
  });
  res.json({ bundle: await one(pool, cur.id, req.userId) });
}));

r.post('/:id/autofill', ah(async (req, res) => {
  const cur = await ownedBundle(pool, req.params.id, req.userId);
  await tx(async (c) => {
    const { rows: items } = await c.query('select key, doc_types, document_id from bundle_items where bundle_id = $1 for update', [cur.id]);
    const docs = await gapDocs(c, req.userId);
    const now = new Date();
    for (const it of items) {
      if (it.document_id) continue;
      const best = docs
        .filter((d) => it.doc_types.includes(d.docType) && !isExpired(d.fields.expiryDate, now))
        .sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || new Date(b.updatedAt) - new Date(a.updatedAt))[0];
      if (best) await c.query('update bundle_items set document_id = $3 where bundle_id = $1 and key = $2', [cur.id, it.key, best._id]);
    }
    await c.query('update bundles set updated_at = now() where id = $1', [cur.id]);
  });
  res.json({ bundle: await one(pool, cur.id, req.userId) });
}));

async function plainFor(docId, owner, req) {
  const doc = await ownedDoc(pool, docId, owner, `id, mime_type, ${FILE_COLS}`).catch(() => { throw httpError(409, 'An assigned document no longer exists.'); });
  const { plain, ok } = await open(recOf(doc));
  if (!ok) {
    await tx((c) => auditIn(c, owner, 'integrity_failure', { targetType: 'document', targetId: doc.id, ip: clientIp(req) }));
    throw httpError(409, INTEGRITY_MSG);
  }
  return { mime: doc.mime_type, plain };
}

r.get('/:id/items/:key/export', ah(async (req, res) => {
  const cur = await ownedBundle(pool, req.params.id, req.userId);
  const { rows } = await query('select key, label, profile, document_id from bundle_items where bundle_id = $1 and key = $2', [cur.id, req.params.key]);
  const item = rows[0];
  if (!item) throw httpError(404, 'No such checklist item.');
  if (!item.document_id) throw httpError(409, 'Assign a document to this item first.');
  const { mime, plain } = await plainFor(item.document_id, req.userId, req);
  const out = await exportItem(plain, mime, profiles[item.profile] || profiles.original);
  await tx((c) => auditIn(c, req.userId, 'export', { targetType: 'bundle', targetId: cur.id, meta: { item: item.key, profile: item.profile }, ip: clientIp(req) }));
  res.set({ 'Content-Type': out.mime, 'Content-Disposition': `attachment; filename="${slug(item.key)}-${slug(cur.name)}.${out.ext}"`, 'Cache-Control': 'private, no-store' }).send(out.buffer);
}));

r.post('/:id/export', ah(async (req, res) => {
  const { maxKB } = z.object({ maxKB: z.number().int().min(50).max(20000).optional() }).parse(req.body || {});
  const cur = await ownedBundle(pool, req.params.id, req.userId);
  const { rows: items } = await query('select label, document_id from bundle_items where bundle_id = $1 and document_id is not null order by position', [cur.id]);
  const files = [];
  for (const item of items) {
    const { mime, plain } = await plainFor(item.document_id, req.userId, req);
    files.push({ buf: plain, mime, name: item.label });
  }
  if (!files.length) throw httpError(409, 'Assign at least one document before exporting.');
  const buffer = await mergeToPdf(files, maxKB);
  await tx((c) => auditIn(c, req.userId, 'export', { targetType: 'bundle', targetId: cur.id, meta: { merged: files.length, maxKB: maxKB || null }, ip: clientIp(req) }));
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${slug(cur.name)}.pdf"`, 'Cache-Control': 'private, no-store' }).send(buffer);
}));

export default r;
