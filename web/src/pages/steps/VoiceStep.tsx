import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Mic, Play, RefreshCw, Rows3, Volume2 } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { api, errorText } from '../../lib/api';
import { tc } from '../../lib/format';
import { Button, Field, Input, Notice, Panel, Select, Slider, Spinner, Toggle } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { useRouting } from '../../components/ProviderPicker';
import { UploadButton } from '../../components/UploadButton';
import { Waveform } from '../../components/Waveform';
import { withApproval } from '../../components/Approval';
import type { AudioProcessing } from '../../types';

interface Voice {
  id: string;
  name: string;
  language?: string;
  previewUrl?: string | null;
  labels?: Record<string, string>;
}

export function VoiceStep() {
  const { project, scenes, asset, jobs, refresh, setProject } = useProject();
  const routing = useRouting();
  const vs = project!.voiceSettings as Record<string, any>;
  const mode = project!.voiceMode;
  const options = (routing?.voice ?? []).filter((o) => !o.blockedReason || o.blockedReason.startsWith('Paid'));
  const [provider, setProvider] = useState<string>(vs.provider ?? '');
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voiceError, setVoiceError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);
  const [proc, setProc] = useState<AudioProcessing>(project!.audioProcessing);
  const running = jobs.some((j) => ['voice_full', 'voice_scenes', 'voice_process'].includes(j.type) && (j.status === 'queued' || j.status === 'running'));

  // Default provider: the first usable one in the routing order
  useEffect(() => {
    if (!provider && options.length) setProvider(options.find((o) => !o.blockedReason)?.id ?? options[0].id);
  }, [options.length]); // eslint-disable-line

  useEffect(() => {
    if (!provider) return;
    setVoices(null);
    setVoiceError('');
    api
      .get(`/api/providers/${provider}/voices`)
      .then((d) => setVoices(d.voices))
      .catch((e) => {
        setVoices([]);
        setVoiceError(errorText(e));
      });
  }, [provider]);

  async function saveVoice(patch: Record<string, unknown>) {
    const voiceSettings = { ...vs, ...patch };
    setProject({ voiceSettings });
    await api.put(`/api/projects/${project!.id}/voice/settings`, { voiceSettings: patch, reprocess: false });
  }
  async function setMode(m: 'full' | 'scene') {
    setProject({ voiceMode: m });
    await api.put(`/api/projects/${project!.id}/voice/settings`, { voiceMode: m, reprocess: false });
  }
  async function run(kind: string, fn: () => Promise<unknown>) {
    setBusy(kind);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }
  const generateFull = () => run('full', () => withApproval((approval) => startJob(`/api/projects/${project!.id}/voice/full`, { provider, approval })));
  const generateScenes = (sceneIds?: string[]) =>
    run('scenes', () => withApproval((approval) => startJob(`/api/projects/${project!.id}/voice/scenes`, { provider, approval, sceneIds })));
  const applyProcessing = () =>
    run('proc', async () => {
      await api.put(`/api/projects/${project!.id}/voice/settings`, { audioProcessing: proc });
      setProject({ audioProcessing: proc });
      await refresh();
    });
  async function sample(v: Voice) {
    if (v.previewUrl) return setSampleUrl(v.previewUrl);
    await run('sample', async () => {
      const r = await withApproval((approval) =>
        api.post(`/api/projects/${project!.id}/voice/sample`, { provider, voiceId: v.id, text: scenes[0]?.dialogue?.slice(0, 160) || 'This is how this voice sounds.', approval }),
      );
      if (r) setSampleUrl(`${r.asset.url}?t=${Date.now()}`);
    });
  }

  const full = asset(project!.fullVoiceAssetId);
  const chosen = voices?.find((v) => v.id === vs.voiceId);
  const markers = useMemo(() => scenes.filter((s) => s.startTime != null).map((s, i) => ({ at: s.startTime!, label: String(i + 1) })), [scenes]);
  const procChanged = JSON.stringify(proc) !== JSON.stringify(project!.audioProcessing);
  const isEleven = provider === 'elevenlabs';

  return (
    <div className="space-y-4">
      <div className="flex rounded-md border border-line p-0.5 text-sm">
        <button onClick={() => setMode('full')} className={clsx('flex h-10 flex-1 items-center justify-center gap-1.5 rounded', mode === 'full' ? 'bg-raised' : 'text-muted')}>
          <Mic className="size-4" /> Full narration
        </button>
        <button onClick={() => setMode('scene')} className={clsx('flex h-10 flex-1 items-center justify-center gap-1.5 rounded', mode === 'scene' ? 'bg-raised' : 'text-muted')}>
          <Rows3 className="size-4" /> Scene by scene
        </button>
      </div>
      <p className="text-sm text-muted">
        {mode === 'full'
          ? 'One continuous voiceover of all scenes, cut to the narration with word timing. Most natural delivery.'
          : 'A separate voiceover per scene, regenerated individually with the same voice and settings. Scenes play back to back.'}
      </p>

      <Panel className="space-y-3 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Voice provider">
            <Select value={provider} onChange={(e) => setProvider(e.target.value)}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}, {o.free ? 'free' : 'paid'}
                  {o.blockedReason ? ` (${o.blockedReason})` : ''}
                </option>
              ))}
              {!options.length && <option value="">No voice provider set up</option>}
            </Select>
          </Field>
          <Field label="Voice">
            {voices === null ? (
              <Spinner />
            ) : (
              <div className="flex gap-2">
                <Select value={vs.voiceId ?? ''} onChange={(e) => {
                  const v = voices.find((x) => x.id === e.target.value);
                  saveVoice({ voiceId: e.target.value, voiceName: v?.name ?? '', provider });
                }}>
                  <option value="">Choose a voice</option>
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {v.language ? ` (${v.language})` : v.labels?.accent ? ` (${v.labels.accent})` : ''}
                    </option>
                  ))}
                </Select>
                <Button aria-label="Play voice sample" icon={<Volume2 className="size-4" />} busy={busy === 'sample'} disabled={!chosen} onClick={() => chosen && sample(chosen)} />
              </div>
            )}
          </Field>
        </div>
        {voiceError && <Notice tone="warn">{voiceError}</Notice>}
        {!options.length && (
          <Notice tone="info">No voice generator is set up. Set up Piper (free, local) or ElevenLabs on the AI providers page, or upload your own recording below.</Notice>
        )}
        {sampleUrl && <audio src={sampleUrl} controls autoPlay className="h-9 w-full" />}
        {isEleven && (
          <details>
            <summary className="cursor-pointer text-sm">ElevenLabs voice settings</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Slider label="Stability" value={vs.stability ?? 0.5} min={0} max={1} step={0.05} onChange={(v) => saveVoice({ stability: v })} />
              <Slider label="Similarity" value={vs.similarity ?? 0.75} min={0} max={1} step={0.05} onChange={(v) => saveVoice({ similarity: v })} />
              <Slider label="Style" value={vs.style ?? 0} min={0} max={1} step={0.05} onChange={(v) => saveVoice({ style: v })} />
              <Slider label="Delivery speed (ElevenLabs)" value={vs.nativeSpeed ?? 1} min={0.7} max={1.2} step={0.05} format={(v) => `${v.toFixed(2)}x`} onChange={(v) => saveVoice({ nativeSpeed: v })} />
              <Field label="Language code (optional)">
                <Input defaultValue={vs.languageCode ?? ''} placeholder="hi, en" onBlur={(e) => saveVoice({ languageCode: e.target.value.trim() })} />
              </Field>
              <div className="pt-6">
                <Toggle checked={vs.speakerBoost ?? true} onChange={(v) => saveVoice({ speakerBoost: v })} label="Speaker boost" />
              </div>
            </div>
          </details>
        )}
        {mode === 'full' ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Mic className="size-4" />} busy={busy === 'full' || running} disabled={!scenes.length} onClick={generateFull}>
              {full ? 'Regenerate voiceover' : 'Generate voiceover'}
            </Button>
            <UploadButton
              projectId={project!.id}
              kind="voice_full"
              accept="audio/*"
              size="md"
              label="Upload my recording"
              onError={setError}
              onDone={(a) => run('upload', () => startJob(`/api/projects/${project!.id}/voice/use-upload`, { assetId: a.id }))}
            />
          </div>
        ) : (
          <Button variant="primary" icon={<Mic className="size-4" />} busy={busy === 'scenes' || running} disabled={!scenes.length} onClick={() => generateScenes()}>
            Generate all scene voiceovers
          </Button>
        )}
        <p className="text-xs text-muted">Text is spoken exactly as written in the scenes. Nothing is shortened or skipped.</p>
      </Panel>

      {error && <Notice tone="error">{error}</Notice>}

      {mode === 'full' && full && (
        <Panel className="space-y-2 p-3">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="font-medium">Narration</h3>
            <span className="tc text-sm text-muted">{tc(full.duration)}</span>
            <span className="text-xs text-muted">
              {[full.meta.provider, full.meta.voiceName].filter(Boolean).join(', ')}. Timing: {full.meta.wordsSource === 'tts' ? 'exact voice timestamps' : full.meta.wordsSource === 'estimated' ? 'estimated, check on Match' : `from ${full.meta.wordsSource} alignment`}
            </span>
          </div>
          <Waveform assetId={full.id} src={full.url} markers={markers} />
          {full.meta.removedSeconds > 0 && <p className="text-xs text-muted">Shortened long pauses by {full.meta.removedSeconds.toFixed(1)} s. No speech was removed.</p>}
          {full.meta.warnings?.map((w: string) => (
            <Notice key={w} tone="warn">
              {w}
            </Notice>
          ))}
        </Panel>
      )}

      {mode === 'scene' && (
        <ol className="space-y-2">
          {scenes.map((s, i) => {
            const a = asset(s.audioAssetId);
            return (
              <li key={s.id} className="rounded-lg border border-line bg-panel p-3">
                <div className="flex items-start gap-2">
                  <span className="tc w-5 text-sm text-muted">{i + 1}</span>
                  <p className="min-w-0 flex-1 text-sm">{s.dialogue}</p>
                  {a && <span className="tc text-xs text-muted">{tc(a.duration)}</span>}
                </div>
                {(s.audioStatus === 'generating' || s.audioStatus === 'queued') && (
                  <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                    <Spinner /> Generating
                  </p>
                )}
                {s.audioStatus === 'error' && <p className="mt-1 text-xs text-bad">{s.audioError}</p>}
                {s.audioStatus === 'stale' && <p className="mt-1 text-xs text-tungsten">Narration text changed. Regenerate this scene.</p>}
                {a && <audio src={a.url} controls preload="none" className="mt-2 h-9 w-full" />}
                <div className="mt-2 flex gap-2">
                  <Button size="sm" icon={<RefreshCw className="size-3.5" />} disabled={running} onClick={() => generateScenes([s.id])}>
                    {a ? 'Regenerate' : 'Generate'}
                  </Button>
                  <UploadButton
                    projectId={project!.id}
                    kind="voice_scene"
                    sceneId={s.id}
                    accept="audio/*"
                    label="Upload"
                    onError={setError}
                    onDone={(up) => run('upload', () => startJob(`/api/projects/${project!.id}/voice/scenes/${s.id}/use-upload`, { assetId: up.id }))}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <Panel className="space-y-3 p-3">
        <h3 className="font-medium">Audio edit</h3>
        <Slider label="Speed (pitch preserved)" value={proc.speed} min={0.5} max={2} step={0.05} format={(v) => `${v.toFixed(2)}x`} onChange={(v) => setProc({ ...proc, speed: v })} />
        <div className="grid grid-cols-2 gap-3">
          {mode === 'full' && (
            <>
              <Slider label="Trim start" value={proc.trimStart} min={0} max={5} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, trimStart: v })} />
              <Slider label="Trim end" value={proc.trimEnd} min={0} max={5} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, trimEnd: v })} />
            </>
          )}
          <Slider label="Fade in" value={proc.fadeIn} min={0} max={3} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, fadeIn: v })} />
          <Slider label="Fade out" value={proc.fadeOut} min={0} max={3} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, fadeOut: v })} />
        </div>
        <Toggle
          checked={proc.removeSilence}
          onChange={(v) => setProc({ ...proc, removeSilence: v })}
          label="Shorten long pauses"
          hint="Only silence is shortened. Trims and cuts are blocked from reaching any timed word, so dialogue is never removed."
        />
        {proc.removeSilence && (
          <div className="grid grid-cols-2 gap-3">
            <Slider label="Pauses longer than" value={proc.minSilence} min={0.2} max={2} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, minSilence: v })} />
            <Slider label="Keep at each side" value={proc.keepSilence} min={0.05} max={0.6} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProc({ ...proc, keepSilence: v })} />
          </div>
        )}
        <div className="flex items-center gap-2">
          <Button icon={<Play className="size-4" />} busy={busy === 'proc'} disabled={!procChanged || running} onClick={applyProcessing}>
            Apply to voiceover
          </Button>
          {procChanged && <span className="text-xs text-muted">Re-processes the existing audio. No new voice credits are used.</span>}
        </div>
      </Panel>

      <StageFooter
        stage="voice"
        next="images"
        canApprove={mode === 'full' ? !!full : scenes.every((s) => s.audioAssetId)}
        blocker={mode === 'full' ? (!full ? 'Generate or upload the voiceover first.' : undefined) : undefined}
      />
    </div>
  );
}
