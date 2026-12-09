import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import clsx from 'clsx';
import { Download, Hammer, Minus, Pause, Play, Plus, Redo2, Scissors, SkipBack, Type, Undo2 } from 'lucide-react';
import { useProject } from '../../store/project';
import { useTimeline, trackKind } from '../../store/timeline';
import { api, errorText } from '../../lib/api';
import { tc } from '../../lib/format';
import { Button, Field, Input, Notice, Panel, Select, Slider, Toggle } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { UploadButton } from '../../components/UploadButton';
import { PreviewPlayer } from '../../components/timeline/PreviewPlayer';
import { TimelineTracks } from '../../components/timeline/TimelineTracks';
import { Inspector } from '../../components/timeline/Inspector';
import type { ProjectOptions, Timeline } from '../../types';

export function TimelineStep() {
  const { project, assets, scenes, refresh, setProject } = useProject();
  const store = useTimeline();
  const { tl, playing, playhead, setPlaying, setPlayhead, undo, redo, splitAtPlayhead, zoom, setZoom, saveState, saveError, ripple, setRipple } = store;
  const [error, setError] = useState('');
  const [building, setBuilding] = useState(false);
  const [tab, setTab] = useState<'edit' | 'captions' | 'audio'>('edit');
  const unlockRef = useRef<() => void>(() => {});
  const onUnlock = useCallback((fn: () => void) => (unlockRef.current = fn), []);
  const hasTimeline = !!(project!.timeline as Timeline).clips?.length;

  useEffect(() => {
    if (store.projectId !== project!.id || !store.tl) store.load(project!.id, hasTimeline ? (project!.timeline as Timeline) : null);
  }, [project!.id]); // eslint-disable-line

  // Clock
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const s = useTimeline.getState();
      const next = s.playhead + (now - last) / 1000;
      last = now;
      if (!s.tl || next >= s.tl.duration) {
        s.setPlayhead(s.tl?.duration ?? 0);
        s.setPlaying(false);
        return;
      }
      s.setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // Keyboard shortcuts on desktop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (e.key === 's' && !e.metaKey && !e.ctrlKey) splitAtPlayhead();
      else if (e.key === 'Delete' || e.key === 'Backspace') useTimeline.getState().deleteSelected();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Save before leaving the step
  useEffect(() => () => void useTimeline.getState().saveNow(), []);

  function togglePlay() {
    if (!playing) {
      unlockRef.current();
      if (tl && playhead >= tl.duration - 0.05) setPlayhead(0);
    }
    setPlaying(!playing);
  }

  async function build() {
    if (hasTimeline && !confirm('Rebuild picture, voice and caption tracks from the scenes? Your music, sound effects and text overlays are kept. A version is saved first.')) return;
    setBuilding(true);
    setError('');
    try {
      const r = await api.post(`/api/projects/${project!.id}/timeline/build`);
      store.load(project!.id, r.timeline);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBuilding(false);
    }
  }

  async function saveOptions(patch: Partial<ProjectOptions>) {
    setProject({ options: { ...project!.options, ...patch } });
    await api.patch(`/api/projects/${project!.id}`, { options: patch });
  }

  if (!tl) {
    return (
      <div className="space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        {scenes.some((s) => s.startTime == null) ? (
          <Notice tone="info">
            The timeline is built from timed scenes. <Link to="../voice" className="text-tungsten underline">Add the voiceover first.</Link>
          </Notice>
        ) : (
          <Panel className="p-4 text-center">
            <p className="mb-3 text-sm text-muted">Lay out every scene, the voiceover and captions on a timeline.</p>
            <Button variant="primary" icon={<Hammer className="size-4" />} busy={building} onClick={build}>
              Build timeline
            </Button>
          </Panel>
        )}
      </div>
    );
  }

  const voiceEnd = Math.max(0, ...tl.clips.filter((c) => ['voice', 'voice_scene'].includes(trackKind(tl, c))).map((c) => c.start + c.duration));
  const visuals = tl.clips.filter((c) => trackKind(tl, c) === 'video').sort((a, b) => a.start - b.start);
  const drift = visuals.filter((c) => {
    const s = scenes.find((x) => x.id === c.sceneId);
    return s?.startTime != null && Math.abs(c.start - s.startTime) > 0.35;
  }).length;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,300px)_1fr]">
        <div className="mx-auto w-full max-w-[300px] lg:max-w-none">
          <PreviewPlayer assets={assets} options={project!.options} aspect={project!.aspect} onUnlock={onUnlock} />
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button aria-label="Back to start" icon={<SkipBack className="size-4" />} onClick={() => setPlayhead(0)} />
            <Button variant="primary" aria-label={playing ? 'Pause' : 'Play'} icon={playing ? <Pause className="size-4" /> : <Play className="size-4" />} onClick={togglePlay} />
            <span className="tc px-1 text-sm">
              {tc(playhead, 2)} / {tc(tl.duration, 1)}
            </span>
            <span className="ml-auto" />
            <Button aria-label="Undo" icon={<Undo2 className="size-4" />} disabled={!store.past.length} onClick={undo} />
            <Button aria-label="Redo" icon={<Redo2 className="size-4" />} disabled={!store.future.length} onClick={redo} />
            <Button aria-label="Split at playhead" icon={<Scissors className="size-4" />} onClick={splitAtPlayhead} />
            <Button aria-label="Zoom out" icon={<Minus className="size-4" />} onClick={() => setZoom(zoom / 1.5)} />
            <Button aria-label="Zoom in" icon={<Plus className="size-4" />} onClick={() => setZoom(zoom * 1.5)} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className={clsx(saveState === 'error' && 'text-bad')}>{saveState === 'saved' ? 'All changes saved' : saveState === 'saving' ? 'Saving' : saveState === 'error' ? `Not saved: ${saveError}` : 'Unsaved changes'}</span>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} /> Ripple scene lengths
            </label>
            <span>Narration {tc(voiceEnd)}</span>
          </div>
          {drift > 0 && <Notice tone="warn">{drift} picture(s) no longer start with their narration. Rebuild the timeline to re-sync, or keep your edit.</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </div>

      <TimelineTracks assets={assets} />

      <div className="flex rounded-md border border-line p-0.5 text-sm">
        {(['edit', 'captions', 'audio'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={clsx('h-9 flex-1 rounded', tab === t ? 'bg-raised' : 'text-muted')}>
            {t === 'edit' ? 'Clip' : t === 'captions' ? 'Captions' : 'Music and SFX'}
          </button>
        ))}
      </div>

      {tab === 'edit' && (
        <Panel className="space-y-3 p-3">
          <Inspector assets={assets} />
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button
              size="sm"
              icon={<Type className="size-3.5" />}
              onClick={() => store.addClip({ trackId: 'text', start: playhead, duration: 2.5, text: 'New text', props: { y: 0.2, size: 1, color: '#ffffff' } })}
            >
              Add text at playhead
            </Button>
            <Button size="sm" icon={<Hammer className="size-3.5" />} busy={building} onClick={build}>
              Rebuild from scenes
            </Button>
          </div>
          <SceneLengths />
        </Panel>
      )}

      {tab === 'captions' && <CaptionStudio projectId={project!.id} options={project!.options} save={saveOptions} onRegenerate={build} />}

      {tab === 'audio' && (
        <Panel className="space-y-3 p-3">
          <div className="flex flex-wrap gap-2">
            <UploadButton
              projectId={project!.id}
              kind="music"
              accept="audio/*"
              label="Add background music"
              onError={setError}
              onDone={async (a) => {
                await refresh();
                store.addClip({ trackId: 'music', start: 0, duration: tl.duration, offset: 0, assetId: a.id, props: { volume: 0.25, duck: true, loop: true, fadeIn: 0.8, fadeOut: 1.5 } });
              }}
            />
            <UploadButton
              projectId={project!.id}
              kind="sfx"
              accept="audio/*"
              label="Add sound effect at playhead"
              onError={setError}
              onDone={async (a) => {
                await refresh();
                store.addClip({ trackId: 'sfx', start: playhead, duration: Math.min(a.duration ?? 2, Math.max(0.2, tl.duration - playhead)), offset: 0, assetId: a.id, props: { volume: 0.9 } });
              }}
            />
          </div>
          <p className="text-sm text-muted">
            Tip for the hook: select the music clip and set Source start so the song's beat drop lands when scene 2 begins ({tc(visuals[1]?.start ?? 0, 2)}).
          </p>
          <details className="text-sm">
            <summary className="cursor-pointer">Where to get music you can legally use</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
              <li>Instagram's own music library, added inside the Instagram app after upload (keeps licensing with Instagram).</li>
              <li>YouTube Audio Library (studio.youtube.com, Audio Library) and Pixabay Music: check each track's licence and attribution rules.</li>
              <li>Free Music Archive and ccMixter tracks under Creative Commons: follow the licence (some forbid commercial use).</li>
              <li>Music you made or bought with a licence that covers social media.</li>
              <li>Do not rip songs from Instagram, YouTube, Spotify or films: that is copyright infringement and reels get muted or removed.</li>
            </ul>
          </details>
        </Panel>
      )}

      <StageFooter stage="timeline" next="preview" canApprove={saveState === 'saved'} />
    </div>
  );
}

function SceneLengths() {
  const { tl, commit, ripple } = useTimeline();
  const { scenes } = useProject();
  if (!tl) return null;
  const visuals = tl.clips.filter((c) => trackKind(tl, c) === 'video').sort((a, b) => a.start - b.start);
  return (
    <details className="border-t border-line pt-3">
      <summary className="cursor-pointer text-sm">Scene lengths (hook, images, CTA)</summary>
      <ol className="mt-2 space-y-1.5">
        {visuals.map((c, i) => {
          const s = scenes.find((x) => x.id === c.sceneId);
          return (
            <li key={c.id} className="flex items-center gap-2 text-sm">
              <span className="tc w-5 text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{s ? `${s.section === 'hook' ? 'Hook: ' : s.section === 'cta' ? 'CTA: ' : ''}${s.dialogue}` : 'Clip'}</span>
              <Input
                type="number"
                inputMode="decimal"
                step={0.1}
                min={0.3}
                className="h-8 w-20"
                key={c.duration.toFixed(2)}
                defaultValue={c.duration.toFixed(2)}
                onBlur={(e) => {
                  const v = Math.max(0.3, Number(e.target.value));
                  if (!Number.isFinite(v) || Math.abs(v - c.duration) < 0.005) return;
                  commit((t) => {
                    const x = t.clips.find((y) => y.id === c.id)!;
                    const delta = v - x.duration;
                    if (ripple) for (const o of t.clips) if (o.trackId === x.trackId && o.id !== x.id && o.start >= x.start + x.duration - 0.001) o.start += delta;
                    x.duration = v;
                  });
                }}
              />
              <span className="text-xs text-muted">s</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-xs text-muted">If the pictures end before the narration, the last picture is held until the narration ends, so the voiceover is never cut.</p>
    </details>
  );
}

function CaptionStudio({ projectId, options, save, onRegenerate }: { projectId: string; options: ProjectOptions; save: (p: Partial<ProjectOptions>) => void; onRegenerate: () => void }) {
  const { tl, commit, setPlayhead } = useTimeline();
  const captions = tl ? tl.clips.filter((c) => trackKind(tl, c) === 'caption').sort((a, b) => a.start - b.start) : [];
  return (
    <Panel className="space-y-3 p-3">
      <Toggle checked={options.captions} onChange={(v) => save({ captions: v })} label="Burn captions into the video" hint="Hindi, English and Hinglish supported. Captions stay editable until export." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Style">
          <Select value={options.captionStyle} onChange={(e) => save({ captionStyle: e.target.value as ProjectOptions['captionStyle'] })}>
            <option value="bold">Bold, highlight spoken word</option>
            <option value="karaoke">Karaoke fill</option>
            <option value="clean">Clean, no highlight</option>
          </Select>
        </Field>
        <Field label="Font (Latin text)">
          <Select value={options.captionFont} onChange={(e) => save({ captionFont: e.target.value as ProjectOptions['captionFont'] })}>
            <option value="Poppins">Poppins Bold</option>
            <option value="Noto Sans Devanagari">Noto Sans Devanagari</option>
          </Select>
        </Field>
        <Field label="Text colour">
          <Input type="color" value={options.captionColor} onChange={(e) => save({ captionColor: e.target.value.toUpperCase() })} className="p-1" />
        </Field>
        <Field label="Highlight colour">
          <Input type="color" value={options.highlightColor} onChange={(e) => save({ highlightColor: e.target.value.toUpperCase() })} className="p-1" />
        </Field>
        <Slider label="Position" value={options.captionPosition} min={0.1} max={0.9} step={0.01} format={(v) => `${Math.round(v * 100)}% down`} onChange={(v) => save({ captionPosition: v })} />
        <Slider label="Size" value={options.captionSize} min={0.6} max={1.6} step={0.05} format={(v) => `${v.toFixed(2)}x`} onChange={(v) => save({ captionSize: v })} />
      </div>
      <p className="text-xs text-muted">Hindi words always use Noto Sans Devanagari automatically.</p>
      <div className="flex flex-wrap gap-2">
        <a href={`/api/projects/${projectId}/captions.srt`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-raised/60 px-2.5 text-[13px]">
          <Download className="size-3.5" /> Download SRT
        </a>
        <Button size="sm" onClick={onRegenerate}>
          Regenerate from voice timing
        </Button>
      </div>
      <ol className="max-h-80 space-y-1 overflow-y-auto">
        {captions.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <button className="tc w-14 shrink-0 text-left text-xs text-muted" onClick={() => setPlayhead(c.start)}>
              {tc(c.start, 1)}
            </button>
            <Input
              className="h-8"
              defaultValue={c.text}
              key={c.id + c.text}
              onBlur={(e) =>
                e.target.value !== c.text &&
                commit((t) => {
                  const x = t.clips.find((y) => y.id === c.id)!;
                  x.text = e.target.value;
                  const ws = e.target.value.split(/\s+/).filter(Boolean);
                  x.words = ws.map((w, i) => ({ text: w, start: (i / ws.length) * x.duration, end: ((i + 1) / ws.length) * x.duration }));
                })
              }
            />
          </li>
        ))}
      </ol>
    </Panel>
  );
}
