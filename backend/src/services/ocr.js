import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { config } from '../config.js';

const MAX_PDF_PAGES = 30;

// Reads the text layer of a PDF with Mozilla's pdf.js (handles object streams
// and cross-reference streams, which older parsers reject).
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
  try {
    const doc = await task.promise;
    let out = '';
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      out += `${tc.items.map((t) => (t.str || '') + (t.hasEOL ? '\n' : ' ')).join('')}\n`;
    }
    return out;
  } finally {
    await task.destroy();
  }
}

let worker;
let chain = Promise.resolve(); // one OCR job at a time per process
const getWorker = async () => (worker ??= await createWorker(config.ocrLangs));

export function extractText(buf, mime) {
  const job = chain.then(() => run(buf, mime));
  chain = job.catch(() => {});
  return job;
}

async function run(buf, mime) {
  if (mime === 'application/pdf') {
    const text = (await pdfText(buf)).trim();
    if (text.length < 20) {
      return { text: '', status: 'skipped', note: 'This PDF has no text layer, so DocNest could not read it. Upload the pages as images (JPG or PNG) to enable reading.' };
    }
    return { text, status: 'done', note: '' };
  }
  if (!config.ocrImages) return { text: '', status: 'skipped', note: 'Reading images is turned off on this server (OCR_IMAGES=off).' };
  const img = await sharp(buf, { failOn: 'none' }).rotate().grayscale().normalise().resize({ width: 2200, withoutEnlargement: true }).png().toBuffer();
  const { data } = await (await getWorker()).recognize(img);
  const note = data.confidence < 60 ? `Low reading confidence (${Math.round(data.confidence)}%). Check the extracted details carefully.` : '';
  return { text: data.text || '', status: 'done', note };
}
