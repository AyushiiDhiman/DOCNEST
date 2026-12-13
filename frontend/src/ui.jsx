import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

/* ---------- formatting ---------- */
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const toInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
export const fmtSize = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const daysUntil = (d) => Math.round((Date.parse(toInput(d)) - Date.parse(todayStr())) / 864e5);

export function daysText(n) {
  if (n < 0) return `expired ${-n} day${n === -1 ? '' : 's'} ago`;
  if (n === 0) return 'today';
  return `in ${n} day${n === 1 ? '' : 's'}`;
}

export function docStatus(d) {
  if (d.ocrStatus === 'pending') return { text: 'Reading…', tone: 'info' };
  if (d.ocrStatus === 'failed') return { text: 'Could not read', tone: 'bad' };
  if (d.fields?.expiryDate && toInput(d.fields.expiryDate) < todayStr()) return { text: 'Expired', tone: 'bad' };
  if (!d.confirmed) return { text: 'Needs your check', tone: 'warn' };
  return { text: 'Confirmed', tone: 'good' };
}

// Expiry note for a list row: only shown when it matters (within 60 days or past).
export function expiryNote(d) {
  const e = d.fields?.expiryDate;
  if (!e) return null;
  const n = daysUntil(e);
  if (n < 0) return { tone: 'bad', text: 'Expired' };
  if (n <= 30) return { tone: 'bad', text: `${n} day${n === 1 ? '' : 's'} left` };
  if (n <= 60) return { tone: 'warn', text: `${n} days left` };
  return null;
}

/* ---------- small components ---------- */
export const Chip = ({ tone = 'neutral', children }) => <span className={`chip chip-${tone}`}>{children}</span>;

export const Empty = ({ title, children, action }) => (
  <div className="empty"><h3>{title}</h3><p>{children}</p>{action}</div>
);

export const ErrorNote = ({ error }) => (error ? <p className="error" role="alert">{error}</p> : null);

export const Skeleton = ({ rows = 4 }) => (
  <div className="skeleton" aria-hidden="true">{Array.from({ length: rows }, (_, i) => <span key={i} style={{ width: `${92 - i * 9}%` }} />)}</div>
);

export function Ring({ value, total, size = 56, stroke = 6 }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, pct = total ? value / total : 0, mid = size / 2;
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${value} of ${total} ready`}>
      <circle cx={mid} cy={mid} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
      <circle cx={mid} cy={mid} r={r} fill="none" stroke={pct === 1 ? 'var(--good)' : 'var(--accent)'} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${c * pct} ${c}`} transform={`rotate(-90 ${mid} ${mid})`} />
      <text x={mid} y={mid} textAnchor="middle" dominantBaseline="central" fontSize={size * 0.3} fontWeight="700" fill="var(--ink)">{value}/{total}</text>
    </svg>
  );
}

const ICONS = {
  today: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10',
  documents: 'M7 3h7l4 4v14H7zM14 3v4h4M9.5 12h5M9.5 16h5',
  applications: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  shared: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  activity: 'M3 12h4l2.5-6 4 12 2.5-6H21',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M6 6 4.6 4.6M19.4 19.4 18 18M6 18l-1.4 1.4M19.4 4.6 18 6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  check: 'M5 12.5 10 17.5 19 7',
  x: 'M6 6l12 12M18 6 6 18',
  logout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
};
export const Icon = ({ name, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

/* ---------- toasts and confirm dialog ---------- */
const FeedbackCtx = createContext(null);
export const useFeedback = () => useContext(FeedbackCtx);

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [ask, setAsk] = useState(null);
  const dialog = useRef(null);
  const nextId = useRef(1);

  const toast = useCallback((text, tone = 'good') => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 8000 : 4000);
  }, []);

  const confirm = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), []);

  useEffect(() => { if (ask && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [ask]);
  const finish = (v) => { const a = ask; setAsk(null); dialog.current?.close(); a?.resolve(v); };

  return (
    <FeedbackCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <span>{t.text}</span>
            <button className="icon-btn" aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><Icon name="x" size={16} /></button>
          </div>
        ))}
      </div>
      <dialog ref={dialog} className="dialog" onCancel={(e) => { e.preventDefault(); finish(false); }} onClick={(e) => { if (e.target === dialog.current) finish(false); }}>
        {ask && (
          <div className="dialog-body">
            <h2>{ask.title}</h2>
            <p className="muted">{ask.body}</p>
            <div className="actions end">
              <button autoFocus onClick={() => finish(false)}>Cancel</button>
              <button className={ask.danger ? 'danger solid' : 'primary'} onClick={() => finish(true)}>{ask.confirmLabel || 'Confirm'}</button>
            </div>
          </div>
        )}
      </dialog>
    </FeedbackCtx.Provider>
  );
}

// Calls fn every ms while active is true.
export function usePoll(fn, active, ms = 2500) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [active, ms]);
}
