import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, saveFile } from '../api.js';
import { ErrorNote, Ring, Skeleton, daysText, daysUntil, fmtDate, toInput, useFeedback } from '../ui.jsx';

const STATUS = {
  ready: { text: 'Ready', tone: 'good' },
  missing: { text: 'Missing', tone: 'bad' },
  expired: { text: 'Expired', tone: 'bad' },
  expires_before_deadline: { text: 'Expires too soon', tone: 'bad' },
  unconfirmed: { text: 'Needs your check', tone: 'warn' },
  processing: { text: 'Reading…', tone: 'info' },
};

export default function BundleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast, confirm } = useFeedback();
  const [bundle, setBundle] = useState(null);
  const [docs, setDocs] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [maxKB, setMaxKB] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    Promise.all([api.get(`/bundles/${id}`), api.get('/documents'), api.get('/bundles/templates')])
      .then(([b, d, t]) => { setBundle(b.bundle); setDocs(d.documents); setProfiles(t.profiles); })
      .catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  const run = (label, fn, done) => async () => {
    setBusy(label);
    try { await fn(); if (done) toast(done); } catch (e) { toast(e.message, 'bad'); } finally { setBusy(''); }
  };
  const update = async (p) => { const r = await p; setBundle(r.bundle); };

  if (error && !bundle) return <ErrorNote error={error} />;
  if (!bundle) return <Skeleton rows={6} />;
  const { summary } = bundle.gap;
  const byId = new Map(docs.map((d) => [d._id, d]));
  const items = bundle.gap.items.filter((it) => !onlyOpen || it.status !== 'ready');

  return (
    <>
      <p className="crumb"><Link to="/bundles">Applications</Link></p>
      <div className="hero">
        <Ring value={summary.ready} total={summary.total} size={84} stroke={8} />
        <div className="grow">
          <h1>{bundle.name}</h1>
          <span className="muted">
            {summary.allReady ? 'Everything is ready to export.' : `${summary.blocking} item${summary.blocking === 1 ? '' : 's'} still need attention.`}
            {bundle.deadline && <> Due {fmtDate(bundle.deadline)}, {daysText(daysUntil(bundle.deadline))}.</>}
          </span>
        </div>
      </div>
      <div className="summary">
        <label className="inline">Deadline
          <input type="date" value={toInput(bundle.deadline)} onChange={(e) => update(api.patch(`/bundles/${id}`, { deadline: e.target.value || null })).catch((er) => toast(er.message, 'bad'))} />
        </label>
        <button onClick={run('fill', () => update(api.post(`/bundles/${id}/autofill`)), 'Checked your documents against this list.')} disabled={!!busy}>Fill from my documents</button>
        <label className="inline"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Show only items that need attention</label>
      </div>

      <ol className="checklist">
        {items.length === 0 && <li className="ok">Nothing needs attention.</li>}
        {items.map((it) => {
          const st = STATUS[it.status];
          const doc = it.documentId ? byId.get(it.documentId) : null;
          const options = [...docs].sort((a, b) => it.docTypes.includes(b.docType) - it.docTypes.includes(a.docType));
          return (
            <li key={it.key} className={`item tone-${st.tone}`}>
              <div className="item-main">
                <strong>{it.label}</strong>
                <span className={`status status-${st.tone}`}>{st.text}</span>
                <span className="muted">{it.status !== 'ready' && it.message}{doc && it.status === 'unconfirmed' && <> <Link to={`/vault/${doc._id}`}>Open to confirm</Link></>}{!doc && it.suggestions?.length > 0 && ' A matching document is in your vault: choose it from the list.'}</span>
              </div>
              <div className="item-controls">
                <label>Document
                  <select value={it.documentId || ''} onChange={(e) => update(api.put(`/bundles/${id}/items/${it.key}`, { documentId: e.target.value || null })).catch((er) => toast(er.message, 'bad'))}>
                    <option value="">None chosen</option>
                    {options.map((d) => <option key={d._id} value={d._id}>{it.docTypes.includes(d.docType) ? '' : 'Other: '}{d.name}</option>)}
                  </select>
                </label>
                <label>Export as
                  <select value={it.profile} onChange={(e) => update(api.put(`/bundles/${id}/items/${it.key}`, { profile: e.target.value })).catch((er) => toast(er.message, 'bad'))}>
                    {Object.entries(profiles).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
                  </select>
                </label>
                <button disabled={!it.documentId || !!busy} onClick={run(it.key, () => saveFile(`/bundles/${id}/items/${it.key}/export`), `Downloaded “${it.label}”.`)}>{busy === it.key ? 'Preparing…' : 'Download'}</button>
              </div>
            </li>
          );
        })}
      </ol>

      <section className="panel">
        <h2>Merge into one PDF</h2>
        <p className="muted">Combines every chosen document in checklist order. Images are shrunk if you set a size limit; existing PDFs are copied as they are.</p>
        <div className="actions">
          <label className="inline">Limit (KB, optional)<input type="number" min="50" value={maxKB} onChange={(e) => setMaxKB(e.target.value)} style={{ width: 110 }} /></label>
          <button className="primary" disabled={!!busy} onClick={run('merge', () => saveFile(`/bundles/${id}/export`, { method: 'POST', body: maxKB ? { maxKB: Number(maxKB) } : {} }), 'Merged PDF downloaded.')}>{busy === 'merge' ? 'Merging…' : 'Download merged PDF'}</button>
        </div>
        <p className="fineprint">Format options such as sizes and dimensions are examples. Check them against the portal you are applying to.</p>
      </section>
      <div className="actions">
        <button className="danger" onClick={async () => {
          if (await confirm({ title: `Delete “${bundle.name}”?`, body: 'This removes the checklist only. Your documents are not affected.', confirmLabel: 'Delete checklist', danger: true })) {
            await api.del(`/bundles/${id}`); toast('Checklist deleted.'); navigate('/bundles');
          }
        }}>Delete checklist</button>
      </div>
    </>
  );
}
