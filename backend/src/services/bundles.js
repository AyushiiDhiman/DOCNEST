import { gapCheck } from './gapcheck.js';

const toItem = (r) => ({ key: r.key, label: r.label, docTypes: r.doc_types, profile: r.profile, documentId: r.document_id });

export async function gapDocs(db, owner) {
  const { rows } = await db.query('select id, name, doc_type, expiry_date, confirmed, ocr_status, updated_at from documents where owner_id = $1', [owner]);
  return rows.map((d) => ({ _id: d.id, name: d.name, docType: d.doc_type, confirmed: d.confirmed, ocrStatus: d.ocr_status, updatedAt: d.updated_at, fields: { expiryDate: d.expiry_date } }));
}

// Loads bundles (all of the owner's, or one) with items and gap check.
export async function loadBundles(db, owner, id = null) {
  const { rows: bs } = await db.query(
    `select id, name, template_id, deadline, created_at, updated_at from bundles where owner_id = $1 ${id ? 'and id = $2' : ''} order by updated_at desc`,
    id ? [owner, id] : [owner],
  );
  if (!bs.length) return [];
  const { rows: its } = await db.query('select * from bundle_items where bundle_id = any($1) order by bundle_id, position', [bs.map((b) => b.id)]);
  const docs = await gapDocs(db, owner);
  return bs.map((b) => {
    const items = its.filter((i) => i.bundle_id === b.id).map(toItem);
    const bundle = { _id: b.id, name: b.name, templateId: b.template_id, deadline: b.deadline, createdAt: b.created_at, updatedAt: b.updated_at, items };
    return { ...bundle, gap: gapCheck(bundle, docs) };
  });
}
