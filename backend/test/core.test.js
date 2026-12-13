import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encrypt, decrypt, sha256 } from '../src/services/crypto.js';
import { entryHash, verifyChain } from '../src/services/chain.js';
import { classify } from '../src/services/classify.js';
import { extractDates } from '../src/services/dates.js';
import { gapCheck } from '../src/services/gapcheck.js';

test('crypto: round trip, tamper and wrong key are rejected', () => {
  const kek = crypto.randomBytes(32);
  const plain = Buffer.from('synthetic marksheet bytes');
  const { blob, wrappedKey } = encrypt(plain, kek);
  assert.deepEqual(decrypt(blob, wrappedKey, kek), plain);
  assert.notDeepEqual(blob.subarray(28), plain);
  const bad = Buffer.from(blob); bad[bad.length - 1] ^= 1;
  assert.throws(() => decrypt(bad, wrappedKey, kek));
  assert.throws(() => decrypt(blob, wrappedKey, crypto.randomBytes(32)));
  assert.equal(sha256(plain).length, 64);
});

function makeChain(n) {
  const out = []; let prev = '';
  for (let seq = 1; seq <= n; seq++) {
    const e = { user: 'u1', seq, action: `a${seq}`, targetType: 'doc', targetId: 'd', meta: { k: seq }, ts: new Date(1700000000000 + seq), prevHash: prev };
    e.hash = entryHash(e); prev = e.hash; out.push(e);
  }
  return out;
}

test('audit chain: valid, edited and removed entries', () => {
  const c = makeChain(5);
  assert.equal(verifyChain(c).ok, true);
  const edited = structuredClone(c); edited[2].action = 'forged';
  assert.deepEqual(verifyChain(edited).brokenAt, 3);
  const removed = c.filter((e) => e.seq !== 3);
  assert.equal(verifyChain(removed).ok, false);
});

test('classify: income certificate, marksheet, unknown', () => {
  assert.equal(classify({ text: 'INCOME CERTIFICATE issued by the Tehsildar. Annual income of the family Rs 2,40,000' }).docType, 'income_certificate');
  assert.equal(classify({ text: 'University Statement of Marks. SGPA 8.2 CGPA 8.0 Semester 5' }).docType, 'marksheet');
  assert.equal(classify({ text: 'lorem ipsum' }).docType, 'other');
  assert.equal(classify({ text: '', filename: 'my_resume.pdf' }).docType, 'resume'); // filename counts as a signal
  assert.equal(classify({ text: 'bank branch' }).docType, 'other'); // weak signals below threshold
});

test('dates: labelled issue and expiry, formats, ambiguity, derived validity', () => {
  const a = extractDates('Date of Issue: 15/03/2025. Valid up to 14-03-2026.');
  assert.equal(a.issueDate, '2025-03-15'); assert.equal(a.expiryDate, '2026-03-14'); assert.equal(a.ambiguous, false);
  const b = extractDates('Issued on 5 March 2025 and valid till March 4, 2026');
  assert.equal(b.issueDate, '2025-03-05'); assert.equal(b.expiryDate, '2026-03-04');
  const c = extractDates('Dated 04/05/2025');
  assert.equal(c.issueDate, '2025-05-04'); assert.equal(c.ambiguous, true);
  const d = extractDates('Date of issue: 01.07.2025. This certificate is valid for 1 year.');
  assert.equal(d.expiryDate, '2026-07-01'); assert.equal(d.expiryDerived, true);
  assert.equal(extractDates('Roll No 12 marks 2020').issueDate, null);
  assert.equal(extractDates('31/02/2025').found.length, 0);
});

test('gap check: statuses and summary', () => {
  const now = new Date('2026-01-10');
  const mk = (id, docType, over = {}) => ({ _id: id, docType, confirmed: true, ocrStatus: 'done', updatedAt: now, fields: {}, ...over });
  const docs = [
    mk('m', 'marksheet'),
    mk('i', 'income_certificate', { fields: { expiryDate: new Date('2026-02-01') } }),
    mk('o', 'income_certificate', { fields: { expiryDate: new Date('2025-12-01') } }),
    mk('u', 'bonafide', { confirmed: false }),
    mk('b', 'identity_proof'),
  ];
  const bundle = { deadline: new Date('2026-03-01'), items: [
    { key: 'marks', label: 'Marksheet', docTypes: ['marksheet'], documentId: 'm' },
    { key: 'inc', label: 'Income', docTypes: ['income_certificate'], documentId: 'i' },
    { key: 'inc2', label: 'Income old', docTypes: ['income_certificate'], documentId: 'o' },
    { key: 'bon', label: 'Bonafide', docTypes: ['bonafide'], documentId: 'u' },
    { key: 'id', label: 'ID', docTypes: ['identity_proof'] },
    { key: 'pic', label: 'Photo', docTypes: ['photo'] },
  ] };
  const r = gapCheck(bundle, docs, now);
  assert.deepEqual(r.items.map((i) => i.status), ['ready', 'expires_before_deadline', 'expired', 'unconfirmed', 'missing', 'missing']);
  assert.deepEqual(r.items[4].suggestions, ['b']);
  assert.equal(r.summary.ready, 1); assert.equal(r.summary.allReady, false);
});
