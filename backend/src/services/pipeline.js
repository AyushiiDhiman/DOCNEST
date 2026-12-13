import { query } from '../db.js';
import { extractText } from './ocr.js';
import { classify, DOC_TYPES } from './classify.js';
import { extractDates } from './dates.js';

// Runs after upload: read text, classify, extract dates. Nothing is trusted
// until the student confirms the result (confirmed stays false). The update is
// keyed on the file's hash, so a slow job cannot overwrite a newer upload.
export async function processDocument(docId, buf, mime, filename, fileHash) {
  try {
    const out = await extractText(buf, mime);
    const text = out.text.replace(/\u0000/g, ''); // Postgres text cannot hold NUL bytes
    let cls = classify({ text, filename });
    if (mime.startsWith('image/') && text.trim().length < 10) {
      cls = { docType: 'photo', category: DOC_TYPES.photo.category, confidence: 0.3, matched: [] };
    }
    const dates = extractDates(text);
    let { issueDate, expiryDate } = dates;
    let note = out.note;
    if (issueDate && expiryDate && expiryDate < issueDate) {
      expiryDate = null;
      note = `${note} The dates found looked inconsistent, so no expiry date was set. Enter it yourself.`.trim();
    }
    await query(
      `update documents set ocr_text = $3, ocr_status = $4, ocr_note = $5, doc_type = $6, class_confidence = $7, class_matched = $8,
         category = case when category = 'Uncategorised' then $9 else category end,
         issue_date = $10, expiry_date = $11, ambiguous_dates = $12, updated_at = now()
       where id = $1 and sha256 = $2`,
      [docId, fileHash, text.slice(0, 50000), out.status, note, cls.docType, cls.confidence, cls.matched, cls.category, issueDate, expiryDate, dates.ambiguous],
    );
  } catch (err) {
    await query("update documents set ocr_status = 'failed', ocr_note = $3 where id = $1 and sha256 = $2", [docId, fileHash, `Reading failed: ${err.message}`.slice(0, 300)]).catch(() => {});
  }
}
