import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import clsx from 'clsx';
import { Clapperboard, Film, Settings as SettingsIcon, Cpu, Gauge } from 'lucide-react';
import { api } from './lib/api';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { SettingsPage } from './pages/Settings';
import { ExportsPage } from './pages/Exports';
import { ProjectPage } from './pages/Project';
import { ProvidersPage } from './pages/Providers';
import { UsagePage } from './pages/Usage';
import { ApprovalDialog } from './components/Approval';
import { Spinner } from './components/ui';

export function App() {
  const [auth, setAuth] = useState<{ required: boolean; authenticated: boolean } | null>(null);

  useEffect(() => {
    const check = () => api.get('/api/auth/status').then(setAuth).catch(() => setAuth({ required: false, authenticated: true }));
    check();
    window.addEventListener('auth-required', check);
    return () => window.removeEventListener('auth-required', check);
  }, []);

  if (!auth) return <div className="grid min-h-dvh place-items-center"><Spinner /></div>;
  if (auth.required && !auth.authenticated) return <Login onDone={() => setAuth({ ...auth, authenticated: true })} />;

  return (
    <div className="min-h-dvh pb-[env(safe-area-inset-bottom)]">
      <header className="sticky top-0 z-30 border-b border-line bg-base/90 backdrop-blur">
        <div className="mx-auto flex h-13 max-w-6xl items-center gap-2 px-3 sm:px-5">
          <NavLink to="/" className="mr-auto flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-md bg-tungsten text-[#1a1206]">
              <Clapperboard className="size-4" />
            </span>
            <span className="wide hidden text-[15px] font-semibold tracking-tight min-[400px]:inline">Reel Studio</span>
          </NavLink>
          <TopLink to="/" icon={<Film className="size-4" />} label="Projects" end />
          <TopLink to="/providers" icon={<Cpu className="size-4" />} label="AI providers" />
          <TopLink to="/usage" icon={<Gauge className="size-4" />} label="Cost" />
          <TopLink to="/exports" icon={<Clapperboard className="size-4" />} label="Exports" />
          <TopLink to="/settings" icon={<SettingsIcon className="size-4" />} label="Settings" />
        </div>
      </header>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/exports" element={<ExportsPage />} />
        <Route path="/providers" element={<ProvidersPage />} />
        <Route path="/usage" element={<UsagePage />} />
        <Route path="/p/:id/*" element={<ProjectPage />} />
      </Routes>
      <ApprovalDialog />
    </div>
  );
}

function TopLink({ to, icon, label, end }: { to: string; icon: React.ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        clsx(
          'flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors',
          isActive ? 'bg-raised text-paper' : 'text-muted hover:text-paper',
        )
      }
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </NavLink>
  );
}
