import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errMsg, setLoginHandler } from './api';
import { Ctx, type AppContext } from './ctx';
import type { Account } from './types';
import { LibraryPage } from './pages/LibraryPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { CollectionsPage } from './pages/CollectionsPage';
import { SearchPage } from './pages/SearchPage';
import { AccountsPage } from './pages/AccountsPage';
import { RecentPage } from './pages/RecentPage';
import { StatsPage } from './pages/StatsPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { ProblemsPage } from './pages/ProblemsPage';

type Tab = 'recent' | 'library' | 'playlists' | 'collections' | 'search' | 'stats' | 'problems' | 'downloads' | 'accounts';
const TABS: { id: Tab; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'library', label: 'Library' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'collections', label: 'Collections' },
  { id: 'search', label: 'Search' },
  { id: 'stats', label: 'Stats' },
  { id: 'problems', label: 'Problem files' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'accounts', label: 'Accounts' },
];

interface Toast {
  id: number;
  msg: string;
  kind: 'ok' | 'error' | 'info';
}

const tabFromHash = (): Tab => {
  const h = location.hash.slice(1) as Tab;
  return TABS.some((t) => t.id === h) ? h : 'library';
};

export function App() {
  const [session, setSession] = useState<{ authRequired: boolean; authenticated: boolean } | null>(null);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [acctId, setAcctId] = useState(() => localStorage.getItem('ppm.acct') ?? '');
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  /** The server can't be reached (e.g. away from home): only the browser's kept copies work. */
  const [offline, setOffline] = useState(false);
  const dirty = useRef(false);

  const notify = useCallback((msg: string, kind: 'ok' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4000);
  }, []);

  const reloadAccounts = useCallback(async () => {
    try {
      setAccounts(await api.accounts());
    } catch (e) {
      notify(errMsg(e), 'error');
      setAccounts([]);
    }
  }, [notify]);

  useEffect(() => {
    setLoginHandler(() => setSession((s) => (s ? { ...s, authenticated: false } : s)));
    api.session().then(setSession, (e) =>
      e instanceof TypeError || !navigator.onLine ? setOffline(true) : setSession({ authRequired: false, authenticated: true }),
    );
  }, []);

  useEffect(() => {
    if (session?.authenticated) reloadAccounts();
  }, [session?.authenticated, reloadAccounts]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  const acct = accounts?.find((a) => a.id === acctId) ?? accounts?.[0];
  // Remembered for offline use (which profile the kept copies belong to).
  useEffect(() => {
    if (acct) localStorage.setItem('ppm.acctCache', JSON.stringify({ id: acct.id, name: acct.name, kind: acct.kind }));
  }, [acct]);

  const confirmLeave = useCallback(() => {
    if (!dirty.current) return true;
    if (!confirm('You have unsaved changes. Discard them?')) return false;
    dirty.current = false;
    return true;
  }, []);

  const ctx: AppContext = useMemo(
    () => ({
      accounts: accounts ?? [],
      acct,
      reloadAccounts,
      notify,
      setDirty: (d: boolean) => {
        dirty.current = d;
      },
      confirmLeave,
      busy: async (label, fn) => {
        setBusyLabel(label);
        try {
          return await fn();
        } catch (e) {
          notify(errMsg(e), 'error');
          return undefined;
        } finally {
          setBusyLabel(null);
        }
      },
    }),
    [accounts, acct, reloadAccounts, notify, confirmLeave],
  );

  const go = (t: Tab) => {
    if (t === tab || !confirmLeave()) return;
    location.hash = t;
  };
  const selectAccount = (id: string) => {
    if (id === acct?.id || !confirmLeave()) return;
    setAcctId(id);
    localStorage.setItem('ppm.acct', id);
  };

  if (offline) {
    let cached: Account | undefined;
    try {
      cached = JSON.parse(localStorage.getItem('ppm.acctCache') ?? 'null') ?? undefined;
    } catch {
      /* none */
    }
    return (
      <Ctx.Provider value={{ ...ctx, acct: cached, accounts: cached ? [cached] : [] }}>
        <div className="app">
          <header className="topbar">
            <div className="brand">
              <span className="logo">≡</span> Plex Manager
            </div>
            <nav>
              <button className="on">Downloads</button>
            </nav>
            <div className="spacer" />
            <button className="link" onClick={() => location.reload()}>Try to connect</button>
          </header>
          <div className="content">
            <DownloadsPage offline />
          </div>
          <div className="toasts" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>
            ))}
          </div>
        </div>
      </Ctx.Provider>
    );
  }
  if (!session) return <div className="boot">Loading…</div>;
  if (session.authRequired && !session.authenticated) return <Login onDone={() => setSession({ ...session, authenticated: true })} />;
  if (!accounts) return <div className="boot">Loading…</div>;

  const needsAccount = !acct;
  const shownTab: Tab = needsAccount ? 'accounts' : tab;

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="logo">≡</span> Plex Manager
          </div>
          <nav>
            {TABS.filter((t) => t.id !== 'problems' || acct?.admin || (accounts ?? []).some((a) => a.admin)).map((t) => (
              <button
                key={t.id}
                className={shownTab === t.id ? 'on' : ''}
                onClick={() => go(t.id)}
                disabled={needsAccount && t.id !== 'accounts'}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="spacer" />
          {acct && (
            <label className="acct-switch">
              {acct.thumb && <img className="avatar sm" src={acct.thumb} alt="" referrerPolicy="no-referrer" />}
              <select value={acct.id} onChange={(e) => selectAccount(e.target.value)} aria-label="Account">
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
          )}
          {session.authRequired && (
            <button className="link" onClick={() => api.logout().then(() => setSession({ ...session, authenticated: false }))}>
              Log out
            </button>
          )}
        </header>

        <div className="content">
          {shownTab === 'library' && acct && <LibraryPage key={acct.id} />}
          {shownTab === 'playlists' && acct && <PlaylistsPage key={acct.id} />}
          {shownTab === 'collections' && acct && <CollectionsPage key={acct.id} />}
          {shownTab === 'search' && acct && <SearchPage key={acct.id} />}
          {shownTab === 'recent' && acct && <RecentPage key={acct.id} />}
          {shownTab === 'stats' && acct && <StatsPage key={acct.id} />}
          {shownTab === 'problems' && acct && <ProblemsPage key={acct.id} />}
          {shownTab === 'downloads' && acct && <DownloadsPage key={acct.id} />}
          {shownTab === 'accounts' && <AccountsPage onSelect={selectAccount} />}
        </div>

        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`} onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
              {t.msg}
            </div>
          ))}
        </div>
        {busyLabel && (
          <div className="busy">
            <div className="spinner" />
            {busyLabel}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="login">
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.login(pw);
            onDone();
          } catch (x) {
            setErr(errMsg(x));
          }
        }}
      >
        <h1>Plex Manager</h1>
        <input type="password" autoFocus placeholder="App password" value={pw} onChange={(e) => setPw(e.target.value)} />
        {err && <div className="error-text small">{err}</div>}
        <button className="primary">Log in</button>
      </form>
    </div>
  );
}
