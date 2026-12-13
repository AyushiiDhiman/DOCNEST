import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { FeedbackProvider, Icon } from './ui.jsx';
import Auth from './pages/Auth.jsx';
import Home from './pages/Home.jsx';
import Vault from './pages/Vault.jsx';
import DocDetail from './pages/DocDetail.jsx';
import Bundles from './pages/Bundles.jsx';
import BundleDetail from './pages/BundleDetail.jsx';
import Shares from './pages/Shares.jsx';
import Audit from './pages/Audit.jsx';
import PublicShare from './pages/PublicShare.jsx';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

const NAV = [['/', 'Today', 'today', true], ['/vault', 'Documents', 'documents'], ['/bundles', 'Applications', 'applications'], ['/shares', 'Sharing', 'shared'], ['/audit', 'Activity', 'activity']];
const THEME_KEY = 'docnest_theme';

function useTheme() {
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem(THEME_KEY); } catch { return null; } });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
  }, [theme]);
  const resolved = theme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const toggle = () => {
    const next = resolved === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* storage unavailable */ }
  };
  return { resolved, toggle };
}

function Shell({ children, theme }) {
  const { user, logout } = useAuth();
  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">DocNest</div>
        <nav aria-label="Main">
          {NAV.map(([to, label, icon, end]) => (
            <NavLink key={to} to={to} end={end} className="nav"><Icon name={icon} /><span>{label}</span></NavLink>
          ))}
        </nav>
        <div className="rail-foot">
          <span className="who">{user.name || user.email}</span>
          <button onClick={theme.toggle} aria-label={theme.resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            <Icon name={theme.resolved === 'dark' ? 'sun' : 'moon'} size={16} /><span className="label">{theme.resolved === 'dark' ? 'Light theme' : 'Dark theme'}</span>
          </button>
          <button onClick={logout} aria-label="Sign out"><Icon name="logout" size={16} /><span className="label">Sign out</span></button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = still checking
  const navigate = useNavigate();
  const theme = useTheme();

  useEffect(() => {
    if (!getToken()) { setUser(null); return; }
    api.get('/auth/me').then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);
  useEffect(() => {
    const out = () => setUser(null);
    window.addEventListener('docnest:logout', out);
    return () => window.removeEventListener('docnest:logout', out);
  }, []);

  const login = (token, u) => { setToken(token); setUser(u); navigate('/'); };
  const logout = () => { setToken(null); setUser(null); navigate('/login'); };

  return (
    <FeedbackProvider>
      <Routes>
        <Route path="/s/:token" element={<PublicShare />} />
        {user === undefined ? (
          <Route path="*" element={<p className="boot">Loading…</p>} />
        ) : !user ? (
          <>
            <Route path="/login" element={<Auth onAuth={login} />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </>
        ) : (
          <Route
            path="*"
            element={
              <AuthCtx.Provider value={{ user, logout }}>
                <Shell theme={theme}>
                  <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/vault" element={<Vault />} />
                    <Route path="/vault/:id" element={<DocDetail />} />
                    <Route path="/bundles" element={<Bundles />} />
                    <Route path="/bundles/:id" element={<BundleDetail />} />
                    <Route path="/shares" element={<Shares />} />
                    <Route path="/audit" element={<Audit />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Shell>
              </AuthCtx.Provider>
            }
          />
        )}
      </Routes>
    </FeedbackProvider>
  );
}
