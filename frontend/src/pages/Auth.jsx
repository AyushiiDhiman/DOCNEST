import { useState } from 'react';
import { api } from '../api.js';
import { ErrorNote } from '../ui.jsx';

export default function Auth({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = mode === 'login' ? { email: f.email, password: f.password } : f;
      const r = await api.post(`/auth/${mode === 'login' ? 'login' : 'register'}`, body);
      onAuth(r.token, r.user);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <section className="auth-pitch">
        <h1>Every document an application asks for, ready before the deadline.</h1>
        <p>Keep your certificates and marksheets in one place. DocNest reads them, checks each application against what you hold, and exports every file at the size the portal allows.</p>
        <ul>
          <li>See what is missing or expiring before the deadline.</li>
          <li>Files are encrypted, and every access is recorded.</li>
          <li>Share selected documents with a link you can revoke.</li>
        </ul>
      </section>
      <form className="auth-card" onSubmit={submit}>
        <h2>{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
        {mode === 'register' && (
          <label>Name<input value={f.name} onChange={set('name')} autoComplete="name" /></label>
        )}
        <label>Email<input type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></label>
        <label>Password
          <input type="password" required minLength={mode === 'register' ? 10 : 1} value={f.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          {mode === 'register' && <small>At least 10 characters.</small>}
        </label>
        <ErrorNote error={error} />
        <button className="primary" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
        <p className="fineprint">Use sample or test documents while evaluating this project. Do not upload real Aadhaar or biometric data.</p>
      </form>
    </div>
  );
}
