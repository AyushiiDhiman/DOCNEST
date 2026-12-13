import { httpError } from '../middleware/util.js';
import { isUuid } from '../db.js';

export const DOC_COLS = 'id, name, category, doc_type, class_confidence, class_matched, tags, sha256, size, mime_type, original_name, ocr_status, ocr_note, issue_date, expiry_date, ambiguous_dates, confirmed, file_uploaded_at, created_at, updated_at';
export const FILE_COLS = 'storage_key, wrapped_key, sha256, hmac';

// Row -> the JSON shape the frontend uses. Storage keys and HMACs never leave the server.
export function toDoc(r, { versions, text } = {}) {
  return {
    _id: r.id, name: r.name, category: r.category, docType: r.doc_type,
    classification: { confidence: r.class_confidence, matched: r.class_matched },
    tags: r.tags, sha256: r.sha256, size: r.size, mimeType: r.mime_type, originalName: r.original_name,
    ocrStatus: r.ocr_status, ocrNote: r.ocr_note,
    fields: { issueDate: r.issue_date, expiryDate: r.expiry_date, ambiguousDates: r.ambiguous_dates },
    confirmed: r.confirmed, createdAt: r.created_at, updatedAt: r.updated_at,
    ...(text !== undefined ? { ocrText: text.slice(0, 3000) } : {}),
    versions: (versions || []).map((v, index) => ({ index, sha256: v.sha256, size: v.size, mimeType: v.mime_type, originalName: v.original_name, uploadedAt: v.uploaded_at })),
  };
}

export const recOf = (r) => ({ storageKey: r.storage_key, wrappedKey: r.wrapped_key, sha256: r.sha256, hmac: r.hmac, mimeType: r.mime_type });

// Fetches one of the owner's documents or throws 404. `db` is a pool or a transaction client.
export async function ownedDoc(db, id, owner, cols = DOC_COLS, { lock = false } = {}) {
  if (!isUuid(id)) throw httpError(404, 'Not found.');
  const { rows } = await db.query(`select ${cols} from documents where id = $1 and owner_id = $2${lock ? ' for update' : ''}`, [id, owner]);
  if (!rows[0]) throw httpError(404, 'Not found.');
  return rows[0];
}

export async function fullDoc(db, id, owner) {
  const row = await ownedDoc(db, id, owner, `${DOC_COLS}, ocr_text`);
  const { rows: versions } = await db.query('select sha256, size, mime_type, original_name, uploaded_at from document_versions where document_id = $1 order by version_no', [id]);
  return toDoc(row, { versions, text: row.ocr_text });
}
