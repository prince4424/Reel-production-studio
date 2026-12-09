import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import clsx from 'clsx';
import { KeyRound, Search, Trash2, Zap, Hand } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { ago, wordCount } from '../lib/format';
import { Button, Input, Notice, Textarea, Spinner } from '../components/ui';
import { Upload } from 'lucide-react';
import type { Asset, StageKey, StageState } from '../types';

interface ProjectSummary {
  id: string;
  name: string;
  mode: 'manual' | 'auto';
  aspect: string;
  stages: Partial<Record<StageKey, StageState>>;
  updatedAt: string;
  sceneCount: number;
  lastRender: Asset | null;
  thumbnail: Asset | null;
  scriptPreview: string;
}

export function Dashboard() {
  const nav = useNavigate();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [routing, setRouting] = useState<{ freeOnly: boolean; offline: boolean; aiImages: boolean; aiVoice: boolean } | null>(null);
  const [name, setName] = useState('');
  const [script, setScript] = useState('');
  const [mode, setMode] = useState<'manual' | 'auto'>('manual');
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  const load = () => api.get('/api/projects').then((d) => setProjects(d.projects)).catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
    api
      .get('/api/providers')
      .then((d) =>
        setRouting({
          freeOnly: d.settings.freeOnly,
          offline: d.settings.offlineMode,
          aiImages: d.routing.image.some((r: any) => !r.blockedReason),
          aiVoice: d.routing.voice.some((r: any) => !r.blockedReason),
        }),
      )
      .catch(() => {});
  }, []);

  async function create() {
    setBusy(true);
    setError('');
    try {
      const { project } = await api.post('/api/projects', { name, script, mode, aspect });
      if (mode === 'auto' && script.trim()) {
        await api.post(`/api/projects/${project.id}/pipeline`, {});
      }
      nav(`/p/${project.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  async function remove(p: ProjectSummary) {
    if (!confirm(`Delete "${p.name}" and all its media? This cannot be undone.`)) return;
    await api.del(`/api/projects/${p.id}`);
    load();
  }

  const filtered = useMemo(
    () => (projects ?? []).filter((p) => p.name.toLowerCase().includes(query.toLowerCase())),
    [projects, query],
  );
  const recent = (projects ?? []).slice(0, 8);
  const words = wordCount(script);

  return (
    <main className="mx-auto max-w-6xl px-3 py-5 sm:px-5 sm:py-8">
      {routing && (!routing.aiImages || !routing.aiVoice) && (
        <Notice tone="warn" className="mb-5">
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="size-4" />
            No {!routing.aiImages && !routing.aiVoice ? 'image or voice' : !routing.aiImages ? 'image' : 'voice'} generator is set up yet.
          </span>{' '}
          You can still upload your own files, or{' '}
          <Link to="/providers" className="text-tungsten underline underline-offset-2">
            set up a free provider
          </Link>
          .
        </Notice>
      )}

      <section className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div>
          <h1 className="wide mb-1 text-[28px] leading-tight font-semibold sm:text-4xl">Paste a script. Get a reel.</h1>
          <p className="mb-4 text-muted">The script is split into scenes, voiced, illustrated and cut to the narration.</p>
          <Textarea
            rows={9}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder="Paste your full reel script here. Hindi, English or Hinglish."
            className="text-[16px]"
          />
          <div className="mt-1.5 flex justify-between text-xs text-muted">
            <span className="tc">{words} words</span>
            <span className="tc">about {Math.round(words / 2.6)} s of narration</span>
          </div>
        </div>
        <div className="space-y-4 lg:pt-[92px]">
          <Input placeholder="Project name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          <div>
            <p className="mb-1.5 text-[13px] text-muted">Workflow</p>
            <div className="grid grid-cols-2 gap-2">
              <ModeButton active={mode === 'manual'} onClick={() => setMode('manual')} icon={<Hand className="size-4" />} title="Manual" text="Approve each stage" />
              <ModeButton active={mode === 'auto'} onClick={() => setMode('auto')} icon={<Zap className="size-4" />} title="One-click" text="Runs every stage" />
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-[13px] text-muted">Format</p>
            <div className="flex gap-2">
              {(['9:16', '1:1', '16:9'] as const).map((a) => (
                <button
                  key={a}
                  onClick={() => setAspect(a)}
                  className={clsx('tc flex h-10 flex-1 items-center justify-center rounded-md border text-sm', aspect === a ? 'border-tungsten text-tungsten' : 'border-line text-muted')}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="primary" className="w-full" busy={busy} onClick={create}>
            {mode === 'auto' && script.trim() ? 'Create and start' : 'Create project'}
          </Button>
          {mode === 'auto' && (
            <p className="text-xs text-muted">One-click still pauses at the storyboard so you can check image prompts before images are paid for. You can turn that off per project.</p>
          )}
        </div>
      </section>

      <section className="mt-10">
        <h2 className="mb-3 text-lg font-semibold">Recent projects</h2>
        {!projects ? (
          <Spinner />
        ) : recent.length === 0 ? (
          <p className="text-muted">No projects yet. Your first reel will show up here.</p>
        ) : (
          <div className="scroll-x -mx-3 flex gap-3 px-3 pb-2 sm:mx-0 sm:px-0">
            {recent.map((p) => (
              <Link key={p.id} to={`/p/${p.id}`} className="group w-[132px] shrink-0">
                <div className="relative aspect-[9/16] overflow-hidden rounded-md border border-line bg-panel">
                  {p.thumbnail ? (
                    <img src={p.thumbnail.url} alt="" className="size-full object-cover transition-transform group-hover:scale-[1.03]" loading="lazy" />
                  ) : (
                    <p className="p-2.5 text-[11px] leading-snug text-muted">{p.scriptPreview || 'Empty script'}</p>
                  )}
                  {p.lastRender && <span className="absolute right-1.5 bottom-1.5 rounded bg-tungsten px-1.5 py-0.5 text-[10px] font-semibold text-[#1a1206]">MP4</span>}
                </div>
                <p className="mt-1.5 truncate text-sm">{p.name}</p>
                <p className="text-xs text-muted">{ago(p.updatedAt)}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="mr-auto text-lg font-semibold">Project library</h2>
          <label className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-raised/60 px-3 text-sm">
            <Upload className="size-4" />
            <span className="hidden sm:inline">Import ZIP</span>
            <input
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  await api.upload('/api/import', f);
                  load();
                } catch (err) {
                  setError(errorText(err));
                }
              }}
            />
          </label>
          <div className="relative w-44 sm:w-64">
            <Search className="pointer-events-none absolute top-3 left-2.5 size-4 text-muted" />
            <Input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-8" />
          </div>
        </div>
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {filtered.map((p) => {
            const done = Object.values(p.stages).filter((s) => s?.status === 'approved' || s?.status === 'done').length;
            return (
              <li key={p.id} className="flex items-center gap-3 bg-panel px-3 py-2.5">
                <Link to={`/p/${p.id}`} className="min-w-0 flex-1">
                  <p className="truncate">{p.name}</p>
                  <p className="tc text-xs text-muted">
                    {p.sceneCount} scenes, {p.aspect}, {p.mode === 'auto' ? 'one-click' : 'manual'}, {done}/10 stages, {ago(p.updatedAt)}
                  </p>
                </Link>
                {p.lastRender && (
                  <a href={`${p.lastRender.url}?download=1`} className="text-sm text-tungsten">
                    MP4
                  </a>
                )}
                <Button variant="quiet" size="sm" aria-label={`Delete ${p.name}`} onClick={() => remove(p)} icon={<Trash2 className="size-4" />} />
              </li>
            );
          })}
          {projects && filtered.length === 0 && <li className="bg-panel px-3 py-4 text-sm text-muted">No matching projects.</li>}
        </ul>
      </section>
    </main>
  );
}

function ModeButton({ active, onClick, icon, title, text }: { active: boolean; onClick: () => void; icon: React.ReactNode; title: string; text: string }) {
  return (
    <button
      onClick={onClick}
      className={clsx('rounded-md border p-2.5 text-left transition-colors', active ? 'border-tungsten bg-tungsten/8' : 'border-line hover:border-muted/50')}
    >
      <span className={clsx('flex items-center gap-1.5 text-sm font-medium', active && 'text-tungsten')}>
        {icon}
        {title}
      </span>
      <span className="block text-xs text-muted">{text}</span>
    </button>
  );
}
