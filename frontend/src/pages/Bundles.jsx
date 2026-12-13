import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Empty, ErrorNote, Ring, Skeleton, daysText, daysUntil, fmtDate } from '../ui.jsx';

const blank = () => ({ label: '', docType: 'other', profile: 'pdf-500kb' });

export default function Bundles() {
  const navigate = useNavigate();
  const [bundles, setBundles] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [types, setTypes] = useState({});
  const [form, setForm] = useState({ templateId: '', name: '', deadline: '' });
  const [rows, setRows] = useState([blank()]);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.get('/bundles'), api.get('/bundles/templates'), api.get('/documents/types')])
      .then(([b, t, ty]) => { setBundles(b.bundles); setTemplates(t.templates); setProfiles(t.profiles); setTypes(ty.docTypes); setForm((f) => ({ ...f, templateId: t.templates[0]?.id || 'custom' })); })
      .catch((e) => setError(e.message));
  }, []);

  const custom = form.templateId === 'custom';
  const setRow = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  async function create(e) {
    e.preventDefault(); setError('');
    const body = { templateId: form.templateId, name: form.name || undefined, deadline: form.deadline || null };
    if (custom) {
      const items = rows.filter((r) => r.label.trim()).map((r) => ({ label: r.label.trim(), docTypes: [r.docType], profile: r.profile }));
      if (!items.length) { setError('Add at least one item to your checklist.'); return; }
      body.items = items;
    }
    try { const { bundle } = await api.post('/bundles', body); navigate(`/bundles/${bundle._id}`); } catch (err) { setError(err.message); }
  }

  const tpl = templates.find((t) => t.id === form.templateId);

  return (
    <>
      <header className="page-head"><h1>Applications</h1></header>
      <ErrorNote error={error} />
      <form className="panel inline-form" onSubmit={create}>
        <h2>Start an application</h2>
        <label>Checklist
          <select value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value })}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value="custom">Build my own checklist</option>
          </select>
        </label>
        <label>Name (optional)<input value={form.name} placeholder={tpl?.name || 'Hostel admission'} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Deadline<input type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></label>
        <button className="primary" type="submit">Create checklist</button>
        {tpl && <p className="muted full">{tpl.description} Requires: {tpl.items.map((i) => i.label).join(', ')}.</p>}
        {custom && (
          <div className="builder">
            <h2>Items to collect</h2>
            {rows.map((r, i) => (
              <div className="builder-row" key={i}>
                <label>Item<input value={r.label} placeholder="Fee receipt" onChange={(e) => setRow(i, { label: e.target.value })} /></label>
                <label>Kind of document
                  <select value={r.docType} onChange={(e) => setRow(i, { docType: e.target.value })}>{Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </label>
                <label>Export as
                  <select value={r.profile} onChange={(e) => setRow(i, { profile: e.target.value })}>{Object.entries(profiles).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}</select>
                </label>
                <button type="button" onClick={() => setRows((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : x))} disabled={rows.length === 1} aria-label={`Remove item ${i + 1}`}>Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => setRows((x) => [...x, blank()])} disabled={rows.length >= 30}>Add another item</button>
          </div>
        )}
      </form>
      {!bundles && !error && <Skeleton rows={3} />}
      {bundles && bundles.length === 0 && <Empty title="No applications yet">Create one above and DocNest will tell you what is missing.</Empty>}
      {bundles && bundles.length > 0 && (
        <ul className="cards">
          {bundles.map((b) => (
            <li key={b._id}>
              <Ring value={b.gap.summary.ready} total={b.gap.summary.total} size={56} />
              <div>
                <Link to={`/bundles/${b._id}`}><strong>{b.name}</strong></Link>
                <span className="muted">{b.deadline ? `Due ${fmtDate(b.deadline)}, ${daysText(daysUntil(b.deadline))}` : 'No deadline set'}</span>
                <span className="muted">{b.gap.summary.blocking === 0 ? 'Everything is ready' : `${b.gap.summary.blocking} still to sort out`}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
