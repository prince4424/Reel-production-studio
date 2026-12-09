import { useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronDown, Combine, Plus, Scissors, Sparkles, Trash2 } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { api, errorText } from '../../lib/api';
import { tc } from '../../lib/format';
import { Button, Field, Input, Notice, Select, Textarea, Toggle } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { ProviderPicker } from '../../components/ProviderPicker';
import { withApproval } from '../../components/Approval';
import type { Scene } from '../../types';

export const SECTION_LABELS: Record<string, string> = {
  hook: 'Hook',
  intro: 'Intro',
  main: 'Story',
  fact: 'Fact',
  transition: 'Transition',
  emotional: 'Emotional',
  ending: 'Ending',
  cta: 'CTA',
};
const MOTIONS = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'shake', 'none'];
const TRANSITIONS = ['fade', 'fadeblack', 'dissolve', 'slideleft', 'slideup', 'circleopen', 'zoomin', 'none'];

const norm = (t: string) =>
  t
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}\p{M}]/gu, ''))
    .filter(Boolean)
    .join(' ');

export function ScenesStep() {
  const { project, scenes, refresh, jobs, setProject } = useProject();
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const analyzing = jobs.some((j) => j.type === 'analyze' && (j.status === 'queued' || j.status === 'running'));
  const analysis = project!.analysis;
  const total = scenes.reduce((a, s) => a + s.estDuration, 0);
  const differs = useMemo(
    () => scenes.length > 0 && norm(scenes.map((s) => s.dialogue).join(' ')) !== norm(project!.script),
    [scenes, project],
  );

  async function analyze() {
    if (scenes.length && !confirm('Re-analysing replaces the current scenes. A version is saved first, so you can restore them. Continue?')) return;
    setBusy(true);
    setError('');
    try {
      await withApproval((approval) => startJob(`/api/projects/${project!.id}/analyze`, { provider: provider || undefined, approval }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function act(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function saveStyle(visualStyle: string) {
    await api.patch(`/api/projects/${project!.id}`, { options: { visualStyle } });
    setProject({ options: { ...project!.options, visualStyle } });
  }

  return (
    <div>
      <div className="grid gap-3 rounded-lg border border-line bg-panel p-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <ProviderPicker capability="text" value={provider} onChange={setProvider} label="Analyse with" />
        <Button variant="primary" icon={<Sparkles className="size-4" />} busy={busy || analyzing} disabled={!project!.script.trim()} onClick={analyze}>
          {scenes.length ? 'Re-analyse script' : 'Analyse script'}
        </Button>
        {analysis.analyzedAt && (
          <p className="text-xs text-muted sm:col-span-2">
            Last analysed with {analysis.provider === 'rules' ? 'the offline rules' : `${analysis.provider} ${analysis.model}`}. Your narration is copied word for word: providers only choose where scenes start and write the visuals.
          </p>
        )}
      </div>

      {error && <Notice tone="error" className="mt-3">{error}</Notice>}
      {project!.stages.analyze?.status === 'pending' && scenes.length > 0 && (
        <Notice tone="warn" className="mt-3">The script changed after these scenes were made. Re-analyse, or edit the scenes by hand.</Notice>
      )}
      {differs && <Notice tone="info" className="mt-3">The scene dialogue no longer matches the script word for word (you edited scenes). The voiceover uses the scene dialogue.</Notice>}

      <details className="mt-3 rounded-lg border border-line bg-panel p-3">
        <summary className="cursor-pointer text-sm">Visual style for every image</summary>
        <Textarea rows={3} className="mt-2" defaultValue={project!.options.visualStyle} onBlur={(e) => saveStyle(e.target.value)} />
        {analysis.styleBible && analysis.styleBible !== project!.options.visualStyle && (
          <p className="mt-2 text-xs text-muted">
            Consistency notes from analysis: {analysis.styleBible}
          </p>
        )}
      </details>

      {project!.mode === 'auto' && (
        <div className="mt-3 rounded-lg border border-line bg-panel p-3">
          <Toggle
            checked={project!.options.autoApproveStoryboard}
            onChange={async (v) => {
              await api.patch(`/api/projects/${project!.id}`, { options: { autoApproveStoryboard: v } });
              setProject({ options: { ...project!.options, autoApproveStoryboard: v } });
            }}
            label="One-click may skip this review"
            hint="Off: the automatic run pauses here so you can check prompts before any images are made. Free providers only either way."
          />
        </div>
      )}

      <div className="mt-5 mb-2 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">{scenes.length} scenes</h2>
        <span className="tc text-sm text-muted">about {tc(total)} of narration</span>
      </div>

      {scenes.length === 0 && !analyzing && (
        <div className="rounded-lg border border-dashed border-line p-5 text-center text-sm text-muted">
          Analyse the script, or add scenes by hand.
          <div className="mt-3">
            <Button icon={<Plus className="size-4" />} onClick={() => act(() => api.post(`/api/projects/${project!.id}/scenes`, { dialogue: '' }))}>
              Add a scene
            </Button>
          </div>
        </div>
      )}

      <ol className="space-y-2">
        {scenes.map((s, i) => (
          <SceneCard
            key={s.id}
            scene={s}
            index={i}
            last={i === scenes.length - 1}
            open={open === s.id}
            onToggle={() => setOpen(open === s.id ? null : s.id)}
            act={act}
            onMove={(dir) => {
              const ids = scenes.map((x) => x.id);
              const j = i + dir;
              [ids[i], ids[j]] = [ids[j], ids[i]];
              act(() => api.post(`/api/projects/${project!.id}/scenes/reorder`, { ids }));
            }}
          />
        ))}
      </ol>

      <StageFooter
        stage="scenes"
        next="voice"
        canApprove={scenes.length > 0 && scenes.every((s) => s.dialogue.trim())}
        blocker="Approving the scenes also approves the image prompts, so images can be generated in a batch."
        autoFrom="voice"
      />
    </div>
  );
}

function SceneCard({
  scene,
  index,
  last,
  open,
  onToggle,
  act,
  onMove,
}: {
  scene: Scene;
  index: number;
  last: boolean;
  open: boolean;
  onToggle: () => void;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  onMove: (dir: -1 | 1) => void;
}) {
  const { project, updateSceneLocal } = useProject();
  const dialogueRef = useRef<HTMLTextAreaElement>(null);
  const base = `/api/projects/${project!.id}/scenes/${scene.id}`;

  function save(patch: Partial<Scene>) {
    updateSceneLocal(scene.id, patch);
    return api.patch(base, patch);
  }

  const field = (key: keyof Scene, label: string, rows = 2) => (
    <Field label={label}>
      <Textarea rows={rows} defaultValue={String(scene[key] ?? '')} onBlur={(e) => e.target.value !== scene[key] && save({ [key]: e.target.value } as any)} />
    </Field>
  );

  return (
    <li className={clsx('rounded-lg border bg-panel', open ? 'border-muted/40' : 'border-line')}>
      <button onClick={onToggle} className="flex w-full items-start gap-3 p-3 text-left" aria-expanded={open}>
        <span className="tc mt-0.5 w-6 shrink-0 text-sm text-muted">{index + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="mb-1 flex flex-wrap items-center gap-2 text-xs">
            <span className={clsx('rounded px-1.5 py-0.5', scene.section === 'hook' || scene.section === 'cta' ? 'bg-tungsten/20 text-tungsten' : 'bg-raised text-muted')}>
              {SECTION_LABELS[scene.section] ?? scene.section}
            </span>
            <span className="tc text-muted">{tc(scene.estDuration)}</span>
            {scene.title && <span className="truncate text-muted">{scene.title}</span>}
          </span>
          <span className={clsx('block text-[15px] leading-snug', !open && 'line-clamp-3')}>{scene.dialogue || <i className="text-muted">No dialogue yet</i>}</span>
        </span>
        <ChevronDown className={clsx('mt-1 size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-line p-3">
          <Field label="Narration (spoken exactly as written)">
            <Textarea ref={dialogueRef} rows={3} defaultValue={scene.dialogue} onBlur={(e) => e.target.value !== scene.dialogue && act(() => save({ dialogue: e.target.value }))} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Section">
              <Select value={scene.section} onChange={(e) => save({ section: e.target.value })}>
                {Object.entries(SECTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Image motion">
              <Select value={scene.motion} onChange={(e) => save({ motion: e.target.value })}>
                {MOTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m.replace('_', ' ')}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Transition into scene">
              <Select value={scene.transition} onChange={(e) => save({ transition: e.target.value })}>
                {TRANSITIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {field('visualDescription', 'What we see')}
          {field('imagePrompt', 'Image prompt', 4)}
          {field('videoPrompt', 'Video prompt', 3)}
          {field('negativePrompt', 'Negative prompt')}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title">
              <Input defaultValue={scene.title} onBlur={(e) => e.target.value !== scene.title && save({ title: e.target.value })} />
            </Field>
            <Field label="On-screen text">
              <Input defaultValue={scene.onScreenText} onBlur={(e) => e.target.value !== scene.onScreenText && save({ onScreenText: e.target.value })} />
            </Field>
            <Field label="Camera">
              <Input defaultValue={scene.camera} onBlur={(e) => save({ camera: e.target.value })} />
            </Field>
            <Field label="Lighting">
              <Input defaultValue={scene.lighting} onBlur={(e) => save({ lighting: e.target.value })} />
            </Field>
            <Field label="Location">
              <Input defaultValue={scene.location} onBlur={(e) => save({ location: e.target.value })} />
            </Field>
            <Field label="Mood">
              <Input defaultValue={scene.mood} onBlur={(e) => save({ mood: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" icon={<ArrowUp className="size-4" />} disabled={index === 0} onClick={() => onMove(-1)}>
              Up
            </Button>
            <Button size="sm" icon={<ArrowDown className="size-4" />} disabled={last} onClick={() => onMove(1)}>
              Down
            </Button>
            <Button
              size="sm"
              icon={<Scissors className="size-4" />}
              title="Place the cursor in the narration where the new scene should start"
              onClick={() => {
                const at = dialogueRef.current?.selectionStart ?? 0;
                if (at <= 0 || at >= scene.dialogue.length) return alert('Tap inside the narration where the new scene should start, then press Split.');
                act(() => api.post(`${base}/split`, { at }));
              }}
            >
              Split at cursor
            </Button>
            <Button size="sm" icon={<Combine className="size-4" />} disabled={last} onClick={() => act(() => api.post(`${base}/merge-next`))}>
              Merge with next
            </Button>
            <Button size="sm" icon={<Plus className="size-4" />} onClick={() => act(() => api.post(`/api/projects/${project!.id}/scenes`, { afterOrder: scene.order }))}>
              Add after
            </Button>
            <Button size="sm" variant="danger" icon={<Trash2 className="size-4" />} onClick={() => confirm('Delete this scene?') && act(() => api.del(base))}>
              Delete
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
