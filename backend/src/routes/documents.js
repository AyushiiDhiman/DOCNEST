import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, query, tx } from '../db.js';
import { ah, httpError, clientIp, INTEGRITY_MSG } from '../middleware/util.js';
import { seal, open, discard, sniff, EXT } from '../services/vault.js';
import { sha256 } from '../services/crypto.js';
import { processDocument } from '../services/pipeline.js';
import { DOC_TYPES } from '../services/classify.js';
import { auditIn } from '../services/audit.js';
import { DOC_COLS, FILE_COLS, toDoc, ownedDoc, fullDoc, recOf } from '../services/docs.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const TYPE_LABELS = Object.fromEntries(Object.entries(DOC_TYPES).map(([k, v]) => [k, v.label]));
const baseName = (n) => (n || 'Untitled').replace(/\.[a-z0-9]{2,4}$/i, '').trim().slice(0, 200) || 'Untitled';

async function acceptUpload(req) {
  if (!req.file) throw httpError(400, 'Attach a PDF, JPG or PNG file in the "file" field.');
  const mime = sniff(req.file.buffer);
  if (!mime) throw httpError(415, 'Only PDF, JPG and PNG files are accepted.');
  return { buf: req.file.buffer, mime, originalName: req.file.originalname || '' };
}

r.get('/types', (req, res) => res.json({ docTypes: TYPE_LABELS }));

r.get('/', ah(async (req, res) => {
  const where = ['owner_id = $1'];
  const params = [req.userId];
  let order = 'updated_at desc';
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q) {
    params.push(q);
    where.push(`(search @@ websearch_to_tsquery('simple', $${params.length}) or name ilike '%' || $${params.length} || '%')`);
    order = `ts_rank(search, websearch_to_tsquery('simple', $${params.length})) desc, updated_at desc`;
  }
  if (req.query.category) { params.push(String(req.query.category)); where.push(`category = $${params.length}`); }
  if (req.query.docType) { params.push(String(req.query.docType)); where.push(`doc_type = $${params.length}`); }
  const { rows } = await query(`select ${DOC_COLS} from documents where ${where.join(' and ')} order by ${order} limit 500`, params);
  res.json({ documents: rows.map((d) => toDoc(d)), docTypes: TYPE_LABELS });
}));

r.post('/', upload.single('file'), ah(async (req, res) => {
  const { buf, mime, originalName } = await acceptUpload(req);
  const hash = sha256(buf);
  const dup = (await query('select id, name from documents where owner_id = $1 and sha256 = $2', [req.userId, hash])).rows[0];
  if (dup) return res.status(409).json({ error: `You already uploaded this exact file as "${dup.name}".`, duplicateOf: dup.id });

  const sealed = await seal(buf);
  let row;
  try {
    row = await tx(async (c) => {
      const ins = await c.query(
        `insert into documents (owner_id, name, category, original_name, mime_type, storage_key, wrapped_key, sha256, hmac, size)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning ${DOC_COLS}`,
        [req.userId, baseName(req.body.name || originalName), String(req.body.category || 'Uncategorised').slice(0, 60) || 'Uncategorised', originalName, mime, sealed.storageKey, sealed.wrappedKey, sealed.sha256, sealed.hmac, sealed.size],
      );
      await auditIn(c, req.userId, 'upload', { targetType: 'document', targetId: ins.rows[0].id, meta: { sha256: sealed.sha256, size: sealed.size }, ip: clientIp(req) });
      return ins.rows[0];
    });
  } catch (e) {
    await discard(sealed);
    if (e.code === '23505') throw httpError(409, 'You already uploaded this exact file.');
    throw e;
  }
  res.status(201).json({ document: toDoc(row) });
  processDocument(row.id, buf, mime, originalName, sealed.sha256); // background; the client polls
}));

r.get('/:id', ah(async (req, res) => {
  res.json({ document: await fullDoc(pool, req.params.id, req.userId) });
}));

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s, 'not a real date').nullable().optional();
const patch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  docType: z.string().refine((t) => t in DOC_TYPES, 'unknown document type').optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  fields: z.object({ issueDate: dateStr, expiryDate: dateStr }).optional(),
  confirmed: z.boolean().optional(),
});

r.patch('/:id', ah(async (req, res) => {
  const b = patch.parse(req.body);
  const doc = await tx(async (c) => {
    const cur = await ownedDoc(c, req.params.id, req.userId, DOC_COLS, { lock: true });
    const n = {
      name: b.name ?? cur.name, category: b.category ?? cur.category, doc_type: b.docType ?? cur.doc_type,
      tags: b.tags ?? cur.tags, confirmed: b.confirmed ?? cur.confirmed,
      issue: cur.issue_date, expiry: cur.expiry_date, ambiguous: cur.ambiguous_dates,
    };
    if (b.fields) {
      if ('issueDate' in b.fields) n.issue = b.fields.issueDate || null;
      if ('expiryDate' in b.fields) n.expiry = b.fields.expiryDate || null;
      n.ambiguous = false;
    }
    if (n.issue && n.expiry && n.expiry < n.issue) throw httpError(400, 'The expiry date cannot be before the issue date.');
    await c.query(
      'update documents set name=$2, category=$3, doc_type=$4, tags=$5, confirmed=$6, issue_date=$7, expiry_date=$8, ambiguous_dates=$9, updated_at=now() where id=$1',
      [cur.id, n.name, n.category, n.doc_type, n.tags, n.confirmed, n.issue, n.expiry, n.ambiguous],
    );
    await auditIn(c, req.userId, 'update', { targetType: 'document', targetId: cur.id, meta: { changed: Object.keys(b) }, ip: clientIp(req) });
    return fullDoc(c, cur.id, req.userId);
  });
  res.json({ document: doc });
}));

r.delete('/:id', ah(async (req, res) => {
  const files = await tx(async (c) => {
    const cur = await ownedDoc(c, req.params.id, req.userId, `id, name, ${FILE_COLS}`, { lock: true });
    const { rows: vs } = await c.query('select storage_key from document_versions where document_id = $1', [cur.id]);
    // Foreign keys remove versions and share entries, and clear checklist links, in this same transaction.
    await c.query('delete from documents where id = $1', [cur.id]);
    await auditIn(c, req.userId, 'delete', { targetType: 'document', targetId: cur.id, meta: { name: cur.name }, ip: clientIp(req) });
    return [cur.storage_key, ...vs.map((v) => v.storage_key)];
  });
  await Promise.all(files.map((storageKey) => discard({ storageKey })));
  res.status(204).end();
}));

r.get('/:id/file', ah(async (req, res) => {
  const doc = await ownedDoc(pool, req.params.id, req.userId, `id, name, mime_type, ${FILE_COLS}`);
  let rec = recOf(doc);
  if (req.query.v !== undefined) {
    const v = Number(req.query.v);
    const { rows } = await query('select storage_key, wrapped_key, sha256, hmac, mime_type from document_versions where document_id = $1 order by version_no', [doc.id]);
    if (!Number.isInteger(v) || !rows[v]) throw httpError(404, 'No such version.');
    rec = recOf(rows[v]);
  }
  const { plain, ok } = await open(rec);
  if (!ok) {
    await tx((c) => auditIn(c, req.userId, 'integrity_failure', { targetType: 'document', targetId: doc.id, ip: clientIp(req) }));
    throw httpError(409, INTEGRITY_MSG);
  }
  const download = req.query.download === '1';
  await tx((c) => auditIn(c, req.userId, download ? 'download' : 'view', { targetType: 'document', targetId: doc.id, ip: clientIp(req) }));
  res.set({
    'Content-Type': rec.mimeType,
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(`${doc.name}.${EXT[rec.mimeType]}`)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Cache-Control': 'private, no-store',
  }).send(plain);
}));

r.post('/:id/replace', upload.single('file'), ah(async (req, res) => {
  await ownedDoc(pool, req.params.id, req.userId, 'id'); // 404 before doing any work
  const { buf, mime, originalName } = await acceptUpload(req);
  const sealed = await seal(buf);
  let doc;
  try {
    doc = await tx(async (c) => {
      const cur = await ownedDoc(c, req.params.id, req.userId, `${DOC_COLS}, ${FILE_COLS}`, { lock: true });
      if (cur.sha256 === sealed.sha256) throw httpError(409, 'This file is identical to the current version.');
      await c.query(
        `insert into document_versions (document_id, version_no, storage_key, wrapped_key, sha256, hmac, size, mime_type, original_name, uploaded_at)
         values ($1, coalesce((select max(version_no) from document_versions where document_id = $1), 0) + 1, $2,$3,$4,$5,$6,$7,$8,$9)`,
        [cur.id, cur.storage_key, cur.wrapped_key, cur.sha256, cur.hmac, cur.size, cur.mime_type, cur.original_name, cur.file_uploaded_at],
      );
      await c.query(
        `update documents set storage_key=$2, wrapped_key=$3, sha256=$4, hmac=$5, size=$6, mime_type=$7, original_name=$8, file_uploaded_at=now(),
           ocr_status='pending', ocr_text='', ocr_note='', confirmed=false, issue_date=null, expiry_date=null, ambiguous_dates=false, updated_at=now()
         where id=$1`,
        [cur.id, sealed.storageKey, sealed.wrappedKey, sealed.sha256, sealed.hmac, sealed.size, mime, originalName],
      );
      const { rows } = await c.query('select count(*)::int as n from document_versions where document_id = $1', [cur.id]);
      await auditIn(c, req.userId, 'replace', { targetType: 'document', targetId: cur.id, meta: { sha256: sealed.sha256, version: rows[0].n }, ip: clientIp(req) });
      return fullDoc(c, cur.id, req.userId);
    });
  } catch (e) {
    await discard(sealed);
    if (e.code === '23505') throw httpError(409, 'You already have a document with this exact file.');
    throw e;
  }
  res.json({ document: doc });
  processDocument(doc._id, buf, mime, originalName, sealed.sha256);
}));

r.get('/:id/verify', ah(async (req, res) => {
  const doc = await ownedDoc(pool, req.params.id, req.userId, `id, ${FILE_COLS}, mime_type`);
  const { rows: vs } = await query('select storage_key, wrapped_key, sha256, hmac, mime_type from document_versions where document_id = $1 order by version_no', [doc.id]);
  const results = [];
  for (const [label, row] of [['current', doc], ...vs.map((v, i) => [`version ${i + 1}`, v])]) {
    results.push({ version: label, sha256: row.sha256, ok: (await open(recOf(row))).ok });
  }
  const ok = results.every((x) => x.ok);
  await tx((c) => auditIn(c, req.userId, 'verify', { targetType: 'document', targetId: doc.id, meta: { ok }, ip: clientIp(req) }));
  res.json({ ok, results });
}));

export default r;
