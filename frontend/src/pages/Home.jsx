import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';
import { Chip, Empty, ErrorNote, Ring, Skeleton, daysText, fmtDate, daysUntil } from '../ui.jsx';

function nextStep({ docs, bundles }) {
  if (docs.length === 0) return { text: 'Add your first document', hint: 'A marksheet or certificate is a good start. DocNest reads it for you.', to: '/vault', cta: 'Add documents' };
  const review = docs.filter((d) => !d.confirmed && d.ocrStatus !== 'pending');
  if (review.length) return { text: `Check ${review.length} document${review.length === 1 ? '' : 's'}`, hint: 'Applications only count a document as ready after you confirm what DocNest read.', to: `/vault/${review[0]._id}`, cta: 'Review the first one' };
  if (bundles.length === 0) return { text: 'Start an application', hint: 'Pick a checklist and DocNest shows what you already have and what is missing.', to: '/bundles', cta: 'Start an application' };
  const open = bundles.filter((b) => b.gap.summary.blocking > 0).sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'))[0];
  if (open) return { text: `${open.name}: ${open.gap.summary.blocking} item${open.gap.summary.blocking === 1 ? '' : 's'} to sort out`, hint: open.deadline ? `Due ${fmtDate(open.deadline)}, ${daysText(daysUntil(open.deadline))}.` : 'No deadline set.', to: `/bundles/${open._id}`, cta: 'Open checklist' };
  return null;
}

export default function Home() {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/documents'), api.get('/reminders?days=60'), api.get('/bundles'), api.get('/shares')])
      .then(([docs, rem, b, s]) => setD({ docs: docs.documents, rem, bundles: b.bundles, shares: s.shares }))
      .catch((e) => setError(e.message));
  }, []);

  const first = user.name ? user.name.split(' ')[0] : '';
  const head = <header className="page-head"><h1>{first ? `Hello, ${first}` : 'Today'}</h1></header>;
  if (error) return <>{head}<ErrorNote error={error} /></>;
  if (!d) return <>{head}<Skeleton rows={5} /></>;

  const review = d.docs.filter((x) => !x.confirmed && x.ocrStatus !== 'pending').length;
  const expired = d.rem.expiring.filter((x) => x.daysLeft < 0).length;
  const activeShares = d.shares.filter((s) => s.status === 'active').length;
  const step = nextStep(d);
  const apps = [...d.bundles].sort((a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'));

  return (
    <>
      {head}
      <div className="stats">
        <Link to="/vault" className="stat"><strong>{d.docs.length}</strong><span>Documents</span></Link>
        <Link to="/vault" className={`stat ${review ? 't-warn' : 't-good'}`}><strong>{review}</strong><span>Need your check</span></Link>
        <Link to="/vault" className={`stat ${expired ? 't-bad' : d.rem.expiring.length ? 't-warn' : 't-good'}`}><strong>{d.rem.expiring.length}</strong><span>{expired ? `Expiring or expired (${expired} expired)` : 'Expiring within 60 days'}</span></Link>
        <Link to="/shares" className="stat"><strong>{activeShares}</strong><span>Active share links</span></Link>
      </div>

      {step && (
        <div className="next">
          <p><strong>{step.text}</strong><span className="muted">{step.hint}</span></p>
          <Link to={step.to}><button className="primary">{step.cta}</button></Link>
        </div>
      )}
      {!step && <p className="ok">You are all set. Every checklist is ready to export.</p>}

      <div className="two-col">
        <section>
          <h2>Applications</h2>
          {apps.length === 0 ? <Empty title="No applications yet">Start one to see what you still need.</Empty> : apps.map((b) => (
            <div key={b._id} className="app-row">
              <Ring value={b.gap.summary.ready} total={b.gap.summary.total} size={46} stroke={5} />
              <div>
                <Link to={`/bundles/${b._id}`}><strong>{b.name}</strong></Link>
                <span className="muted">{b.deadline ? `Due ${fmtDate(b.deadline)}, ${daysText(daysUntil(b.deadline))}` : 'No deadline set'}</span>
              </div>
              {b.gap.summary.blocking > 0 ? <Chip tone="warn">{b.gap.summary.blocking} not ready</Chip> : <Chip tone="good">Ready</Chip>}
            </div>
          ))}
        </section>
        <section>
          <h2>Expiring documents</h2>
          {d.rem.expiring.length === 0 ? <p className="muted">No documents expire in the next 60 days.</p> : (
            <ul className="rows">
              {d.rem.expiring.map((x) => (
                <li key={x.id}>
                  <Link to={`/vault/${x.id}`}>{x.name}</Link>
                  <span className="muted">{fmtDate(x.expiryDate)}, {daysText(x.daysLeft)}</span>
                  <Chip tone={x.daysLeft < 0 ? 'bad' : x.daysLeft <= 30 ? 'bad' : 'warn'}>{x.daysLeft < 0 ? 'Expired' : `${x.daysLeft} days`}</Chip>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
