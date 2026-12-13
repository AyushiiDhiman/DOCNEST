import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { exportItem, mergeToPdf, ExportError } from '../src/services/exporter.js';

// A noisy synthetic scan, so compression has real work to do.
async function fakeScan(w = 1600, h = 2200) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = 120 + ((i * 2654435761) >>> 24) % 100;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

const profile = (o) => ({ kind: 'pdf', maxKB: 200, ...o });

test('photo profile: exact size and limit', async () => {
  const out = await exportItem(await fakeScan(), 'image/png', profile({ kind: 'jpeg', maxKB: 50, width: 200, height: 230 }));
  const m = await sharp(out.buffer).metadata();
  assert.equal(out.mime, 'image/jpeg');
  assert.deepEqual([m.width, m.height], [200, 230]);
  assert.ok(out.buffer.length <= 50_000);
});

test('pdf profile: image becomes a PDF under the limit', async () => {
  const out = await exportItem(await fakeScan(), 'image/png', profile({ maxKB: 500 }));
  assert.equal(out.mime, 'application/pdf');
  assert.ok(out.buffer.length <= 500_000);
  assert.equal((await PDFDocument.load(out.buffer)).getPageCount(), 1);
});

test('pdf profile: oversized existing PDF is refused with a clear message', async () => {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 40; i++) pdf.addPage().drawText('page '.repeat(300));
  const big = Buffer.from(await pdf.save());
  await assert.rejects(() => exportItem(big, 'application/pdf', profile({ maxKB: 1 })), (e) => e instanceof ExportError && /upload the pages as images/.test(e.message));
});

test('photo profile rejects a PDF input', async () => {
  const pdf = Buffer.from(await (await PDFDocument.create()).save());
  await assert.rejects(() => exportItem(pdf, 'application/pdf', profile({ kind: 'jpeg', maxKB: 50 })), ExportError);
});

test('merge: PDF plus image gives two pages', async () => {
  const a = await PDFDocument.create(); a.addPage();
  const merged = await mergeToPdf([{ buf: Buffer.from(await a.save()), mime: 'application/pdf', name: 'a' }, { buf: await fakeScan(800, 1000), mime: 'image/png', name: 'b' }]);
  assert.equal((await PDFDocument.load(merged)).getPageCount(), 2);
});
