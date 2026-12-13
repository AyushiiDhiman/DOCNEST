import { Router } from 'express';
import { pool, query } from '../db.js';
import { ah } from '../middleware/util.js';
import { loadBundles } from '../services/bundles.js';

const r = Router();
const TODAY = "(now() at time zone 'utc')::date";

// Computed on request, so reminders are always current. Email or push delivery
// would need a scheduler and a mail service, which this version leaves out.
r.get('/', ah(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
  const { rows } = await query(
    `select id, name, doc_type, expiry_date, (expiry_date - ${TODAY}) as days_left from documents
      where owner_id = $1 and expiry_date is not null and expiry_date <= ${TODAY} + $2::int order by expiry_date`,
    [req.userId, days],
  );
  const expiring = rows.map((d) => ({ id: d.id, name: d.name, docType: d.doc_type, expiryDate: d.expiry_date, daysLeft: d.days_left }));
  const today = (await query(`select ${TODAY}::text as d`)).rows[0].d;
  const deadlines = (await loadBundles(pool, req.userId))
    .filter((b) => b.deadline && b.deadline >= today)
    .map((b) => ({ id: b._id, name: b.name, deadline: b.deadline, daysLeft: Math.round((Date.parse(b.deadline) - Date.parse(today)) / 864e5), blocking: b.gap.summary.blocking }))
    .filter((b) => b.daysLeft <= 14 && b.blocking > 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  res.json({ expiring, deadlines });
}));

export default r;
