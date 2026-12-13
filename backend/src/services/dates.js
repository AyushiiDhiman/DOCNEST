// Extracts issue and expiry dates from OCR text. Indian documents write
// DD/MM/YYYY, so numeric dates are read day-first and flagged when the
// reading is ambiguous (both parts <= 12) so the student can confirm.
const MONTHS = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };

function mk(y, m, d) {
  if (y < 100) y += y <= 69 ? 2000 : 1900;
  const dt = new Date(Date.UTC(y, m, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d ? dt : null;
}

const NUM = /(?<!\d)(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})(?!\d)/g;
const DMY = /(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s,.\-]+([a-z]{3,9})[\s,.\-]+(\d{4})(?!\d)/gi;
const MDY = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/gi;
const EXP = /valid(?:ity)?\s*(?:up\s*to|upto|till|until|through|thru|to)?|expir(?:y|es|ation)(?:\s*date)?(?:\s*on)?/gi;
const ISSUE = /date\s+of\s+issu(?:e|ance)|issued(?:\s+on)?|issue\s+date|dated/gi;

const iso = (d) => d.toISOString().slice(0, 10);
const lastIndex = (re, s) => { let i = -1; for (const m of s.matchAll(re)) i = m.index; return i; };

function addMonths(d, n) {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + n);
  return r;
}

export function extractDates(text = '') {
  const found = [];
  for (const m of text.matchAll(NUM)) {
    const a = +m[1], b = +m[2];
    const d = mk(+m[3], b - 1, a);
    if (d) found.push({ index: m.index, end: m.index + m[0].length, date: d, ambiguous: a <= 12 && b <= 12 && a !== b });
  }
  for (const m of text.matchAll(DMY)) {
    const mo = MONTHS[m[2].toLowerCase()];
    const d = mo === undefined ? null : mk(+m[3], mo, +m[1]);
    if (d) found.push({ index: m.index, end: m.index + m[0].length, date: d, ambiguous: false });
  }
  for (const m of text.matchAll(MDY)) {
    const mo = MONTHS[m[1].toLowerCase()];
    const d = mo === undefined ? null : mk(+m[3], mo, +m[2]);
    if (d) found.push({ index: m.index, end: m.index + m[0].length, date: d, ambiguous: false });
  }
  found.sort((x, y) => x.index - y.index);

  let prevEnd = 0;
  for (const f of found) {
    const before = text.slice(Math.max(prevEnd, f.index - 40), f.index);
    const e = lastIndex(EXP, before), i = lastIndex(ISSUE, before);
    f.label = e < 0 && i < 0 ? null : e > i ? 'expiry' : 'issue';
    prevEnd = f.end;
  }

  const issue = found.find((f) => f.label === 'issue');
  const expiry = found.find((f) => f.label === 'expiry');
  let expiryDate = expiry ? expiry.date : null;
  let derived = false;
  if (!expiryDate && issue) {
    const v = text.match(/valid\s+for\s+(\d{1,2})\s*(year|yr|month)s?/i);
    if (v) { expiryDate = addMonths(issue.date, +v[1] * (v[2].toLowerCase() === 'month' ? 1 : 12)); derived = true; }
  }
  const ambiguous = [issue, expiry].some((f) => f && f.ambiguous);
  return {
    issueDate: issue ? iso(issue.date) : null,
    expiryDate: expiryDate ? iso(expiryDate) : null,
    expiryDerived: derived,
    ambiguous,
    found: found.map((f) => ({ date: iso(f.date), label: f.label, ambiguous: f.ambiguous })),
  };
}
