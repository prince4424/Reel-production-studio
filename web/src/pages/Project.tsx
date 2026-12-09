import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useParams } from 'react-router';
import clsx from 'clsx';
import { Check, Hand, Zap, X } from 'lucide-react';
import { useProject } from '../store/project';
import { api, errorText } from '../lib/api';
import { Notice, Progress, Spinner, Button } from '../components/ui';
import type { StageKey } from '../types';
import { ScriptStep } from './steps/ScriptStep';
import { ScenesStep } from './steps/ScenesStep';
import { VoiceStep } from './steps/VoiceStep';
import { ImagesStep } from './steps/ImagesStep';
import { VideoStep } from './steps/VideoStep';
import { AlignStep } from './steps/AlignStep';
import { StoryboardStep } from './steps/StoryboardStep';
import { TimelineStep } from './steps/TimelineStep';
import { PreviewStep } from './steps/PreviewStep';
import { ExportStep } from './steps/ExportStep';

export const STEPS: { path: string; label: string; stages: StageKey[] }[] = [
  { path: 'script', label: 'Script', stages: ['script'] },
  { path: 'scenes', label: 'Scenes', stages: ['analyze', 'scenes'] },
  { path: 'voice', label: 'Voice', stages: ['voice'] },
  { path: 'images', label: 'Images', stages: ['images'] },
  { path: 'video', label: 'Video', stages: [] },
  { path: 'match', label: 'Match', stages: ['align'] },
  { path: 'storyboard', label: 'Storyboard', stages: ['storyboard'] },
  { path: 'timeline', label: 'Timeline', stages: ['timeline'] },
  { path: 'preview', label: 'Preview', stages: ['preview'] },
  { path: 'export', label: 'Export', stages: ['export'] },
];

const JOB_LABELS: Record<string, string> = {
  analyze: 'Analyzing script',
  voice_full: 'Generating full voiceover',
  voice_scenes: 'Generating scene voiceovers',
  voice_process: 'Processing audio',
  images: 'Generating images',
  video: 'Generating video clip',
  image: 'Generating image',
  align: 'Matching images to dialogue',
  render: 'Rendering video',
  pipeline: 'One-click pipeline',
};

export function ProjectPage() {
  const { id } = useParams();
  const { project, loading, error, load, jobs } = useProject();

  useEffect(() => {
    if (id) load(id);
  }, [id, load]);

  if (error && !project) return <main className="mx-auto max-w-3xl px-3 py-8"><Notice tone="error">{error}</Notice></main>;
  if (loading || !project) return <main className="grid min-h-[50dvh] place-items-center"><Spinner /></main>;

  const firstOpen = STEPS.find((s) => s.stages.length && s.stages.some((st) => project.stages[st]?.status !== 'approved'))?.path ?? 'export';
  const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting');

  return (
    <main className="mx-auto max-w-6xl px-3 pt-4 pb-16 sm:px-5">
      <ProjectHeader />
      <StageRail />
      {active.map((j) => (
        <div key={j.id} className="mb-3 rounded-md border border-line bg-panel px-3 py-2">
          <div className="mb-1.5 flex items-center gap-2 text-sm">
            {j.status === 'waiting' ? <Hand className="size-4 text-tungsten" /> : <Spinner />}
            <span className="font-medium">{JOB_LABELS[j.type] ?? j.type}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{j.message}</span>
            {j.status !== 'waiting' && (
              <Button size="sm" variant="quiet" icon={<X className="size-4" />} onClick={() => api.post(`/api/projects/${project.id}/jobs/${j.id}/cancel`).then(() => useProject.getState().refresh())}>
                Cancel
              </Button>
            )}
          </div>
          {j.status !== 'waiting' && <Progress value={j.progress} />}
          {j.status === 'waiting' && j.result?.waitingFor === 'scenes' && (
            <NavLink to="scenes" className="mt-1 inline-block text-sm text-tungsten underline">
              Review scenes
            </NavLink>
          )}
        </div>
      ))}
      <RecentJobErrors />
      <Routes>
        <Route index element={<Navigate to={firstOpen} replace />} />
        <Route path="script" element={<ScriptStep />} />
        <Route path="scenes" element={<ScenesStep />} />
        <Route path="voice" element={<VoiceStep />} />
        <Route path="images" element={<ImagesStep />} />
        <Route path="video" element={<VideoStep />} />
        <Route path="match" element={<AlignStep />} />
        <Route path="storyboard" element={<StoryboardStep />} />
        <Route path="timeline" element={<TimelineStep />} />
        <Route path="preview" element={<PreviewStep />} />
        <Route path="export" element={<ExportStep />} />
      </Routes>
    </main>
  );
}

function RecentJobErrors() {
  const { jobs } = useProject();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const recent = jobs.filter((j) => j.status === 'error' && !dismissed.includes(j.id) && Date.now() - new Date(j.updatedAt).getTime() < 10 * 60_000).slice(0, 2);
  return (
    <>
      {recent.map((j) => (
        <Notice key={j.id} tone="error" className="mb-3 flex items-start gap-2">
          <span className="flex-1">
            <b className="font-medium">{JOB_LABELS[j.type] ?? j.type} failed.</b> {j.error}
          </span>
          <button aria-label="Dismiss" onClick={() => setDismissed((d) => [...d, j.id])}>
            <X className="size-4" />
          </button>
        </Notice>
      ))}
    </>
  );
}

function ProjectHeader() {
  const { project, setProject, refresh } = useProject();
  const [name, setName] = useState(project!.name);
  const [error, setError] = useState('');
  useEffect(() => setName(project!.name), [project!.name]);

  async function saveName() {
    if (name.trim() && name !== project!.name) {
      await api.patch(`/api/projects/${project!.id}`, { name });
      setProject({ name });
    }
  }
  async function setMode(mode: 'manual' | 'auto') {
    setError('');
    try {
      await api.patch(`/api/projects/${project!.id}`, { mode });
      setProject({ mode });
      if (mode === 'auto') await api.post(`/api/projects/${project!.id}/pipeline`, {});
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Project name"
          className="wide min-w-0 flex-1 rounded-md bg-transparent px-1 py-1 text-xl font-semibold hover:bg-panel focus:bg-panel focus:outline-none sm:text-2xl"
        />
        <div className="flex rounded-md border border-line p-0.5 text-sm">
          <button
            onClick={() => setMode('manual')}
            className={clsx('flex h-8 items-center gap-1.5 rounded px-2.5', project!.mode === 'manual' ? 'bg-raised text-paper' : 'text-muted')}
          >
            <Hand className="size-3.5" /> Manual
          </button>
          <button
            onClick={() => setMode('auto')}
            className={clsx('flex h-8 items-center gap-1.5 rounded px-2.5', project!.mode === 'auto' ? 'bg-tungsten text-[#1a1206]' : 'text-muted')}
          >
            <Zap className="size-3.5" /> One-click
          </button>
        </div>
      </div>
      {error && <Notice tone="error" className="mt-2">{error}</Notice>}
    </div>
  );
}

/** The film-strip stage rail: approved stages fill with tungsten. */
function StageRail() {
  const { project } = useProject();
  return (
    <nav aria-label="Workflow stages" className="scroll-x -mx-3 mb-4 px-3 sm:mx-0 sm:px-0">
      <ol className="flex min-w-max overflow-hidden rounded-md border border-line bg-panel">
        {STEPS.map((step, i) => {
          const states = step.stages.map((s) => project!.stages[s]?.status);
          const approved = states.length > 0 && states.every((s) => s === 'approved');
          const done = !approved && states.length > 0 && states.every((s) => s === 'done' || s === 'approved');
          return (
            <li key={step.path} className="border-r border-line last:border-r-0">
              <NavLink
                to={step.path}
                className={({ isActive }) =>
                  clsx(
                    'relative flex h-12 min-w-[84px] flex-col justify-center px-3 transition-colors',
                    approved ? 'bg-tungsten text-[#1a1206]' : done ? 'bg-tungsten/15' : '',
                    isActive && !approved && 'bg-raised',
                    isActive && 'shadow-[inset_0_-3px_0_var(--color-paper)]',
                  )
                }
              >
                <span className={clsx('tc text-[11px]', approved ? 'text-[#1a1206]/70' : 'text-muted')}>{String(i + 1).padStart(2, '0')}</span>
                <span className="condensed flex items-center gap-1 text-[15px] leading-none font-semibold">
                  {step.label}
                  {approved && <Check className="size-3.5" />}
                </span>
              </NavLink>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
