import { sha256 } from './crypto.js';

// Deterministic JSON so the same entry always hashes the same way.
export function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v instanceof Date ? v.toISOString() : v ?? null);
}

export function entryHash(e) {
  return sha256(stable({
    prevHash: e.prevHash || '',
    user: String(e.user),
    seq: e.seq,
    action: e.action,
    targetType: e.targetType || '',
    targetId: e.targetId || '',
    meta: e.meta || {},
    ts: new Date(e.ts).toISOString(),
  }));
}

// entries must be sorted by seq ascending. Detects edits and removals from
// the middle. Truncating the newest entries cannot be detected by the chain
// alone: anchor the latest hash somewhere the database admin cannot write.
export function verifyChain(entries) {
  let prev = '';
  for (const e of entries) {
    if ((e.prevHash || '') !== prev) return { ok: false, brokenAt: e.seq, reason: 'previous-hash mismatch' };
    if (entryHash(e) !== e.hash) return { ok: false, brokenAt: e.seq, reason: 'entry hash mismatch' };
    prev = e.hash;
  }
  return { ok: true, count: entries.length, head: prev };
}
