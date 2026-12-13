// Dates are compared as calendar days, so a document is still valid on the
// day it says "valid up to".
const day = (d) => new Date(d).toISOString().slice(0, 10);
export const isExpired = (expiry, now = new Date()) => !!expiry && day(expiry) < day(now);

// Compares a bundle's checklist with the documents the student holds.
// Statuses, in order of precedence: missing, processing, expired,
// expires_before_deadline, unconfirmed, ready.
export function gapCheck(bundle, docs, now = new Date()) {
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const deadline = bundle.deadline ? day(bundle.deadline) : null;
  const items = bundle.items.map((it) => {
    const doc = it.documentId ? byId.get(String(it.documentId)) : null;
    const base = { key: it.key, label: it.label, profile: it.profile, docTypes: it.docTypes, documentId: doc ? String(doc._id) : null };
    if (!doc) {
      const suggestions = docs
        .filter((d) => it.docTypes.includes(d.docType))
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
        .slice(0, 3)
        .map((d) => String(d._id));
      return { ...base, status: 'missing', message: 'No document assigned', suggestions };
    }
    const exp = doc.fields?.expiryDate ? day(doc.fields.expiryDate) : null;
    if (doc.ocrStatus === 'pending') return { ...base, status: 'processing', message: 'Still reading this document' };
    if (exp && isExpired(exp, now)) return { ...base, status: 'expired', message: `Expired on ${exp}` };
    if (exp && deadline && exp < deadline) return { ...base, status: 'expires_before_deadline', message: `Expires on ${exp}, before the deadline on ${deadline}` };
    if (!doc.confirmed) return { ...base, status: 'unconfirmed', message: 'Confirm the extracted details' };
    return { ...base, status: 'ready', message: 'Ready' };
  });
  const ready = items.filter((i) => i.status === 'ready').length;
  return { items, summary: { total: items.length, ready, blocking: items.length - ready, allReady: ready === items.length } };
}
