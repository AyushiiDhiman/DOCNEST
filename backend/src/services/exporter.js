import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { EXT } from './mime.js';

export class ExportError extends Error {
  constructor(message) { super(message); this.status = 422; }
}

const QUALITIES = [85, 75, 65, 55, 45, 35, 25];
const WIDTHS = [1600, 1300, 1000, 800, 600];
const kb = (n) => Math.round(n / 1000);

async function encodeJpeg(buf, w, h, q) {
  let p = sharp(buf, { failOn: 'none' }).rotate();
  p = w && h ? p.resize(w, h, { fit: 'cover' }) : w ? p.resize({ width: w, withoutEnlargement: true }) : p;
  return p.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
}

async function imagePdf(jpeg) {
  const pdf = await PDFDocument.create();
  const img = await pdf.embedJpg(jpeg);
  const W = 595.28, H = 841.89, m = 24;
  const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height, 1);
  const page = pdf.addPage([W, H]);
  page.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
  return Buffer.from(await pdf.save());
}

// Converts one stored file to the size and type a portal expects.
export async function exportItem(buf, mime, profile) {
  if (profile.kind === 'original') return { buffer: buf, mime, ext: EXT[mime] };
  const isImage = mime.startsWith('image/');
  const max = profile.maxKB * 1000;

  if (profile.kind === 'jpeg') {
    if (!isImage) throw new ExportError('This format needs an image (JPG or PNG), but the document is a PDF.');
    const widths = profile.width ? [profile.width] : WIDTHS;
    for (const w of widths) for (const q of QUALITIES) {
      const out = await encodeJpeg(buf, w, profile.height, q);
      if (out.length <= max) return { buffer: out, mime: 'image/jpeg', ext: 'jpg' };
    }
    throw new ExportError(`Could not get this image under ${profile.maxKB} KB without making it unreadable. Try a simpler scan.`);
  }

  if (profile.kind === 'pdf') {
    if (!isImage) {
      if (buf.length <= max) return { buffer: buf, mime, ext: 'pdf' };
      throw new ExportError(`This PDF is ${kb(buf.length)} KB, above the ${profile.maxKB} KB limit. DocNest can shrink images but not existing PDFs; upload the pages as images instead.`);
    }
    for (const w of WIDTHS) for (const q of QUALITIES) {
      const out = await imagePdf(await encodeJpeg(buf, w, undefined, q));
      if (out.length <= max) return { buffer: out, mime: 'application/pdf', ext: 'pdf' };
    }
    throw new ExportError(`Could not get this scan under ${profile.maxKB} KB and keep it readable.`);
  }
  throw new ExportError('Unknown format profile.');
}

// Merges PDFs and images into one PDF, shrinking images step by step if a size limit is set.
export async function mergeToPdf(files, maxKB) {
  const levels = [[1600, 80], [1300, 65], [1000, 50], [800, 35]];
  let last = 0;
  for (const [w, q] of levels) {
    const out = await PDFDocument.create();
    for (const f of files) {
      if (f.mime === 'application/pdf') {
        let src;
        try { src = await PDFDocument.load(f.buf, { ignoreEncryption: true }); }
        catch { throw new ExportError(`"${f.name}" could not be read as a PDF.`); }
        (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
      } else {
        const img = await out.embedJpg(await encodeJpeg(f.buf, w, undefined, q));
        const W = 595.28, H = 841.89, m = 24;
        const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height, 1);
        out.addPage([W, H]).drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s });
      }
    }
    const buffer = Buffer.from(await out.save());
    last = buffer.length;
    if (!maxKB || buffer.length <= maxKB * 1000) return buffer;
  }
  throw new ExportError(`The merged file is ${kb(last)} KB, above the ${maxKB} KB limit even after shrinking images.`);
}
