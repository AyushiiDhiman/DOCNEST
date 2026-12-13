// End-to-end API test against a real PostgreSQL. It DROPS and recreates the
// public schema of the database it is pointed at, so use a throwaway database
// whose name contains "test". Skipped when TEST_DATABASE_URL is not set.
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/docnest_test npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ ? 'set TEST_DATABASE_URL to a throwaway database (name must contain "test")' : !/test/i.test(new URL(URL_).pathname) ? 'refusing: database name must contain "test"' : false;

const hex = () => crypto.randomBytes(32).toString('hex');
let base, db, storageDir, audit;
const call = async (method, p, { token, json, form } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(`${base}/api${p}`, { method, headers, body });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
};
const file = (buf, name, type) => { const f = new FormData(); f.append('file', new Blob([buf], { type }), name); return f; };
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const ddmmyyyy = (n) => day(n).split('-').reverse().join('/');

async function textPdf(lines) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 22, size: 13, font }));
  return Buffer.from(await pdf.save());
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); }
}
const register = async (email) => (await call('POST', '/auth/register', { json: { email, password: 'correct-horse-battery', name: email.split('@')[0] } })).data.token;

test('DocNest API on PostgreSQL', { skip }, async (t) => {
  storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docnest-test-'));
  Object.assign(process.env, {
    DATABASE_URL: URL_, STORAGE_DIR: storageDir, JWT_SECRET: hex(), MASTER_KEY_HEX: hex(), INTEGRITY_KEY_HEX: hex(),
    CLIENT_ORIGIN: 'http://localhost:5173', OCR_IMAGES: 'off', AUTH_RATE_LIMIT: '1000', PUBLIC_RATE_LIMIT: '1000',
  });
  db = await import('../src/db.js');
  await db.pool.query('drop schema public cascade; create schema public;');
  await db.migrate();
  await db.migrate(); // idempotent
  audit = await import('../src/services/audit.js');
  const { createApp } = await import('../src/app.js');
  const server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.close(); await db.pool.end(); fs.rmSync(storageDir, { recursive: true, force: true }); });

  let A, B, docId, bundleId;

  await t.test('auth: register, duplicate, weak password, login, me, no token', async () => {
    A = await register('asha@example.com');
    B = await register('ben@example.com');
    assert.ok(A && B);
    assert.equal((await call('POST', '/auth/register', { json: { email: 'ASHA@example.com', password: 'correct-horse-battery' } })).status, 409);
    assert.equal((await call('POST', '/auth/register', { json: { email: 'x@example.com', password: 'short' } })).status, 400);
    assert.equal((await call('POST', '/auth/login', { json: { email: 'asha@example.com', password: 'wrong-password-1' } })).status, 401);
    assert.equal((await call('POST', '/auth/login', { json: { email: 'asha@example.com', password: 'correct-horse-battery' } })).status, 200);
    assert.equal((await call('GET', '/auth/me', { token: A })).data.user.email, 'asha@example.com');
    assert.equal((await call('GET', '/documents')).status, 401);
    assert.equal((await call('GET', '/documents', { token: 'garbage' })).status, 401);
  });

  await t.test('upload: PDF is read, classified, dates extracted; dupes and bad types rejected', async () => {
    const pdf = await textPdf(['INCOME CERTIFICATE', 'Annual income of the family: Rs 2,40,000', `Date of Issue: ${ddmmyyyy(-5)}`, `Valid up to ${ddmmyyyy(300)}`]);
    const up = await call('POST', '/documents', { token: A, form: file(pdf, 'income_cert.pdf', 'application/pdf') });
    assert.equal(up.status, 201);
    docId = up.data.document._id;
    assert.equal(up.data.document.storageKey, undefined);
    assert.equal(up.data.document.hmac, undefined);
    const d = await until(async () => { const r = await call('GET', `/documents/${docId}`, { token: A }); return r.data.document.ocrStatus !== 'pending' && r.data.document; });
    assert.equal(d.ocrStatus, 'done');
    assert.equal(d.docType, 'income_certificate');
    assert.equal(d.fields.issueDate, day(-5));
    assert.equal(d.fields.expiryDate, day(300));
    assert.equal(d.confirmed, false);
    assert.equal((await call('POST', '/documents', { token: A, form: file(pdf, 'again.pdf', 'application/pdf') })).status, 409);
    assert.equal((await call('POST', '/documents', { token: A, form: file(Buffer.from('plain text'), 'x.pdf', 'application/pdf') })).status, 415);
    assert.equal((await call('POST', '/documents', { token: A, form: new FormData() })).status, 400);
  });

  await t.test('isolation: another user cannot read, change, delete, share or fetch the file', async () => {
    assert.equal((await call('GET', `/documents/${docId}`, { token: B })).status, 404);
    assert.equal((await call('PATCH', `/documents/${docId}`, { token: B, json: { name: 'stolen' } })).status, 404);
    assert.equal((await call('GET', `/documents/${docId}/file`, { token: B })).status, 404);
    assert.equal((await call('GET', `/documents/${docId}/verify`, { token: B })).status, 404);
    assert.equal((await call('DELETE', `/documents/${docId}`, { token: B })).status, 404);
    assert.equal((await call('GET', '/documents', { token: B })).data.documents.length, 0);
    assert.equal((await call('POST', '/shares', { token: B, json: { docIds: [docId], purpose: 'steal it' } })).status, 404);
    assert.equal((await call('GET', '/documents/not-a-uuid', { token: A })).status, 404);
  });

  await t.test('edit and search: confirm, validation, text search, partial name match', async () => {
    const bad = await call('PATCH', `/documents/${docId}`, { token: A, json: { fields: { expiryDate: day(-50) } } });
    assert.equal(bad.status, 400);
    assert.equal((await call('PATCH', `/documents/${docId}`, { token: A, json: { fields: { expiryDate: '2026-02-31' } } })).status, 400);
    const ok = await call('PATCH', `/documents/${docId}`, { token: A, json: { confirmed: true, name: 'Income certificate 2026' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.document.confirmed, true);
    assert.equal((await call('GET', '/documents?q=annual', { token: A })).data.documents.length, 1); // text inside the PDF
    assert.equal((await call('GET', '/documents?q=incom', { token: A })).data.documents.length, 1);  // partial name
    assert.equal((await call('GET', '/documents?q=zzzzqq', { token: A })).data.documents.length, 0);
    assert.equal((await call('GET', '/documents?docType=marksheet', { token: A })).data.documents.length, 0);
  });

  await t.test('applications: gap check, autofill, export one item, merge', async () => {
    const mk = await call('POST', '/bundles', { token: A, json: { templateId: 'scholarship', deadline: day(30) } });
    assert.equal(mk.status, 201);
    bundleId = mk.data.bundle._id;
    assert.equal(mk.data.bundle.gap.summary.total, 8);
    assert.equal(mk.data.bundle.gap.summary.ready, 0);
    const fill = (await call('POST', `/bundles/${bundleId}/autofill`, { token: A })).data.bundle;
    const inc = fill.gap.items.find((i) => i.key === 'income');
    assert.equal(inc.status, 'ready');
    assert.equal(inc.documentId, docId);
    assert.equal(fill.gap.summary.ready, 1);
    assert.equal(fill.gap.items.find((i) => i.key === 'marksheet').status, 'missing');

    // A deadline after the certificate expires must be flagged.
    const late = (await call('PATCH', `/bundles/${bundleId}`, { token: A, json: { deadline: day(400) } })).data.bundle;
    assert.equal(late.gap.items.find((i) => i.key === 'income').status, 'expires_before_deadline');
    await call('PATCH', `/bundles/${bundleId}`, { token: A, json: { deadline: day(30) } });

    const one = await call('GET', `/bundles/${bundleId}/items/income/export`, { token: A });
    assert.equal(one.status, 200);
    assert.equal(one.headers.get('content-type'), 'application/pdf');
    assert.equal((await call('GET', `/bundles/${bundleId}/items/marksheet/export`, { token: A })).status, 409);
    const merged = await call('POST', `/bundles/${bundleId}/export`, { token: A, json: {} });
    assert.equal(merged.status, 200);
    assert.equal((await PDFDocument.load(merged.data)).getPageCount(), 1);

    assert.equal((await call('GET', `/bundles/${bundleId}`, { token: B })).status, 404);
    assert.equal((await call('PUT', `/bundles/${bundleId}/items/income`, { token: B, json: { documentId: null } })).status, 404);
  });

  await t.test('applications: cannot assign a document that belongs to someone else', async () => {
    const pdf = await textPdf(['BONAFIDE CERTIFICATE', 'is a bonafide student of B.Tech']);
    const bDoc = (await call('POST', '/documents', { token: B, form: file(pdf, 'bonafide.pdf', 'application/pdf') })).data.document._id;
    const r = await call('PUT', `/bundles/${bundleId}/items/bonafide`, { token: A, json: { documentId: bDoc } });
    assert.equal(r.status, 404);
  });

  await t.test('applications: custom checklist and photo export to an exact size', async () => {
    const png = await sharp({ create: { width: 900, height: 1100, channels: 3, background: { r: 90, g: 120, b: 160 } } })
      .composite([{ input: Buffer.from(Array.from({ length: 300 * 300 * 3 }, (_, i) => (i * 7919) % 251)), raw: { width: 300, height: 300, channels: 3 }, left: 100, top: 100 }]).png().toBuffer();
    const up = await call('POST', '/documents', { token: A, form: file(png, 'me.png', 'image/png') });
    assert.equal(up.status, 201);
    const pid = up.data.document._id;
    const d = await until(async () => { const r = await call('GET', `/documents/${pid}`, { token: A }); return r.data.document.ocrStatus !== 'pending' && r.data.document; });
    assert.equal(d.docType, 'photo'); // no text found -> guessed photograph
    await call('PATCH', `/documents/${pid}`, { token: A, json: { confirmed: true } });
    const mk = (await call('POST', '/bundles', { token: A, json: { templateId: 'custom', name: 'Hostel form', items: [{ label: 'My photo', docTypes: ['photo'], profile: 'photo-50kb' }] } })).data.bundle;
    assert.equal(mk.name, 'Hostel form');
    const filled = (await call('POST', `/bundles/${mk._id}/autofill`, { token: A })).data.bundle;
    assert.equal(filled.gap.summary.ready, 1);
    const out = await call('GET', `/bundles/${mk._id}/items/${mk.items[0].key}/export`, { token: A });
    assert.equal(out.status, 200);
    const m = await sharp(out.data).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['jpeg', 200, 230]);
    assert.ok(out.data.length <= 50_000);
    assert.equal((await call('POST', '/bundles', { token: A, json: { templateId: 'custom', items: [] } })).status, 400);
  });

  await t.test('sharing: public access, view-only blocks download, revoke, expiry', async () => {
    const mk = await call('POST', '/shares', { token: A, json: { docIds: [docId], purpose: 'Internship at Acme', permission: 'view', expiresInHours: 24 } });
    assert.equal(mk.status, 201);
    const tok = mk.data.url.split('/s/')[1];
    const shareId = mk.data.id;
    const meta = await call('GET', `/public/shares/${tok}`);
    assert.equal(meta.status, 200);
    assert.equal(meta.data.documents[0].name, 'Income certificate 2026');
    const view = await call('GET', `/public/shares/${tok}/files/${docId}?download=1`);
    assert.equal(view.status, 200);
    assert.match(view.headers.get('content-disposition'), /^inline/); // view-only ignores download=1
    assert.equal((await call('GET', `/public/shares/${tok}/files/${bDocOf()}`)).status, 404);
    assert.equal((await call('GET', '/public/shares/not-a-real-token')).status, 404);
    const list = (await call('GET', '/shares', { token: A })).data.shares[0];
    assert.equal(list.accessCount, 1);
    assert.equal(list.status, 'active');
    assert.equal(list.docs[0].name, 'Income certificate 2026');
    const log = (await call('GET', `/shares/${shareId}/log`, { token: A })).data.log;
    assert.deepEqual(log.map((l) => l.action).sort(), ['open', 'view']);
    assert.equal((await call('DELETE', `/shares/${shareId}`, { token: B })).status, 404);
    assert.equal((await call('DELETE', `/shares/${shareId}`, { token: A })).status, 204);
    assert.equal((await call('GET', `/public/shares/${tok}`)).status, 410);

    const dl = (await call('POST', '/shares', { token: A, json: { docIds: [docId], purpose: 'Download ok', permission: 'download' } })).data;
    const t2 = dl.url.split('/s/')[1];
    assert.match((await call('GET', `/public/shares/${t2}/files/${docId}?download=1`)).headers.get('content-disposition'), /^attachment/);
    await db.pool.query("update share_links set expires_at = now() - interval '1 minute' where id = $1", [dl.id]);
    assert.equal((await call('GET', `/public/shares/${t2}`)).status, 410);
    const hashed = await db.pool.query('select token_hash from share_links where id = $1', [dl.id]);
    assert.notEqual(hashed.rows[0].token_hash, t2); // only a hash is stored
  });
  function bDocOf() { return '00000000-0000-4000-8000-000000000000'; }

  await t.test('versions: replace keeps history; old version downloadable', async () => {
    const v2 = await textPdf(['INCOME CERTIFICATE', 'Annual income of the family: Rs 3,00,000', `Date of Issue: ${ddmmyyyy(-1)}`, `Valid up to ${ddmmyyyy(364)}`]);
    const r = await call('POST', `/documents/${docId}/replace`, { token: A, form: file(v2, 'income_cert_v2.pdf', 'application/pdf') });
    assert.equal(r.status, 200);
    assert.equal(r.data.document.versions.length, 1);
    assert.equal(r.data.document.confirmed, false); // must be confirmed again
    assert.equal((await call('POST', `/documents/${docId}/replace`, { token: A, form: file(v2, 'same.pdf', 'application/pdf') })).status, 409);
    await until(async () => (await call('GET', `/documents/${docId}`, { token: A })).data.document.ocrStatus === 'done');
    const cur = (await call('GET', `/documents/${docId}`, { token: A })).data.document;
    assert.equal(cur.fields.expiryDate, day(364));
    const old = await call('GET', `/documents/${docId}/file?v=0&download=1`, { token: A });
    assert.equal(old.status, 200);
    assert.ok(Buffer.from(old.data).toString('latin1').startsWith('%PDF'));
    assert.equal((await call('GET', `/documents/${docId}/file?v=5`, { token: A })).status, 404);
    await call('PATCH', `/documents/${docId}`, { token: A, json: { confirmed: true } });
  });

  await t.test('reminders: expiring documents and deadlines with missing items', async () => {
    await call('PATCH', `/documents/${docId}`, { token: A, json: { fields: { expiryDate: day(10) } } });
    const rem = (await call('GET', '/reminders?days=30', { token: A })).data;
    assert.equal(rem.expiring.length, 1);
    assert.equal(rem.expiring[0].daysLeft, 10);
    await call('PATCH', `/bundles/${bundleId}`, { token: A, json: { deadline: day(7) } });
    const rem2 = (await call('GET', '/reminders', { token: A })).data;
    assert.equal(rem2.deadlines[0].daysLeft, 7);
    assert.ok(rem2.deadlines[0].blocking > 0);
  });

  await t.test('integrity: a corrupted stored file is refused and logged', async () => {
    const files = fs.readdirSync(storageDir);
    const key = (await db.pool.query('select storage_key from documents where id = $1', [docId])).rows[0].storage_key;
    assert.ok(files.includes(key));
    const p = path.join(storageDir, key);
    const good = fs.readFileSync(p);
    const bad = Buffer.from(good); bad[bad.length - 3] ^= 0xff;
    fs.writeFileSync(p, bad);
    assert.equal((await call('GET', `/documents/${docId}/file`, { token: A })).status, 409);
    assert.equal((await call('GET', `/documents/${docId}/verify`, { token: A })).data.ok, false);
    assert.equal((await call('GET', `/bundles/${bundleId}/items/income/export`, { token: A })).status, 409);
    const entries = (await call('GET', '/audit?limit=200', { token: A })).data.entries;
    assert.ok(entries.some((e) => e.action === 'integrity_failure'));
    fs.writeFileSync(p, good);
    assert.equal((await call('GET', `/documents/${docId}/verify`, { token: A })).data.ok, true);
  });

  await t.test('integrity: swapping the stored hash in the database is detected (HMAC)', async () => {
    const before = (await db.pool.query('select sha256 from documents where id = $1', [docId])).rows[0].sha256;
    await db.pool.query('update documents set sha256 = $2 where id = $1', [docId, 'a'.repeat(64)]);
    assert.equal((await call('GET', `/documents/${docId}/verify`, { token: A })).data.ok, false);
    await db.pool.query('update documents set sha256 = $2 where id = $1', [docId, before]);
    assert.equal((await call('GET', `/documents/${docId}/verify`, { token: A })).data.ok, true);
  });

  await t.test('audit log: valid chain, parallel writers stay ordered, tampering is detected', async () => {
    const me = (await call('GET', '/auth/me', { token: B })).data.user.id;
    await Promise.all(Array.from({ length: 12 }, (_, i) => audit.audit(me, 'parallel', { meta: { i } })));
    const ok = (await call('GET', '/audit/verify', { token: B })).data;
    assert.equal(ok.ok, true);
    assert.ok(ok.count >= 13);
    const seqs = (await db.pool.query('select seq from audit_log where user_id = $1 order by seq', [me])).rows.map((r) => r.seq);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1));

    assert.equal((await call('GET', '/audit/verify', { token: A })).data.ok, true);
    const aId = (await call('GET', '/auth/me', { token: A })).data.user.id;
    await db.pool.query("update audit_log set action = 'forged' where user_id = $1 and seq = 2", [aId]);
    const broken = (await call('GET', '/audit/verify', { token: A })).data;
    assert.equal(broken.ok, false);
    assert.equal(broken.brokenAt, 2);
    assert.equal((await call('GET', '/audit/verify', { token: B })).data.ok, true); // other users unaffected
  });

  await t.test('delete: cascades to versions, share entries and checklist links in one step', async () => {
    const live = (await call('POST', '/shares', { token: A, json: { docIds: [docId], purpose: 'before delete' } })).data;
    const filesBefore = fs.readdirSync(storageDir).length;
    assert.equal((await call('DELETE', `/documents/${docId}`, { token: A })).status, 204);
    const n = async (sql, p) => (await db.pool.query(sql, p)).rows[0].n;
    assert.equal(await n('select count(*)::int as n from documents where id = $1', [docId]), 0);
    assert.equal(await n('select count(*)::int as n from document_versions where document_id = $1', [docId]), 0);
    assert.equal(await n('select count(*)::int as n from share_link_docs where document_id = $1', [docId]), 0);
    assert.equal(await n('select count(*)::int as n from bundle_items where document_id = $1', [docId]), 0);
    assert.equal(fs.readdirSync(storageDir).length, filesBefore - 2); // current file + 1 old version
    const bundle = (await call('GET', `/bundles/${bundleId}`, { token: A })).data.bundle;
    assert.equal(bundle.gap.items.find((i) => i.key === 'income').status, 'missing');
    const sh = (await call('GET', '/shares', { token: A })).data.shares.find((s) => s._id === live.id);
    assert.deepEqual(sh.docs, []);
  });
});
