import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Minus, Play, Plus, Wand2 } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { api, errorText } from '../../lib/api';
import { tc } from '../../lib/format';
import { Button, Notice, Panel } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { ProviderPicker } from '../../components/ProviderPicker';
import { withApproval } from '../../components/Approval';

/** Match images to dialogue: scene boundaries on the narration, with manual nudging. */
export function AlignStep() {
  const { project, scenes, asset, refresh } = useProject();
  const [starts, setStarts] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [aligner, setAligner] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);
  const full = asset(project!.fullVoiceAssetId);
  const mode = project!.voiceMode;
  const timed = scenes.every((s) => s.startTime != null);

  useEffect(() => setStarts(scenes.map((s) => s.startTime ?? 0)), [scenes]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const onTime = () => {
      if (stopAt.current != null && a.currentTime >= stopAt.current) {
        a.pause();
        stopAt.current = null;
      }
    };
    a.addEventListener('timeupdate', onTime);
    return () => a.removeEventListener('timeupdate', onTime);
  }, [full?.url]);

  function playScene(i: number) {
    if (mode === 'scene') {
      const a = asset(scenes[i].audioAssetId);
      if (a) new Audio(a.url).play();
      return;
    }
    if (!audio.current) return;
    audio.current.currentTime = starts[i];
    stopAt.current = i < starts.length - 1 ? starts[i + 1] : null;
    audio.current.play();
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      await api.post(`/api/projects/${project!.id}/align/boundaries`, { starts });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function realign() {
    setError('');
    try {
      await withApproval((approval) => startJob(`/api/projects/${project!.id}/voice/realign`, { aligner: aligner || undefined, approval }));
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (!timed) {
    return (
      <Notice tone="info">
        Scene timing comes from the voiceover. <Link to="../voice" className="text-tungsten underline">Generate or upload the voiceover first.</Link>
      </Notice>
    );
  }

  const changed = starts.some((s, i) => Math.abs(s - (scenes[i].startTime ?? 0)) > 0.001);
  const total = mode === 'full' ? full?.duration ?? 0 : scenes.at(-1)?.endTime ?? 0;
  const source = scenes[0]?.alignSource;

  return (
    <div className="space-y-3">
      <Notice tone={source === 'estimated' ? 'warn' : 'info'}>
        {source === 'tts' && 'Scene cuts come from exact word timestamps returned with the voice.'}
        {source === 'estimated' && 'Scene cuts are estimated from text length and pauses. Play each scene and nudge its start if the picture changes too early or late.'}
        {source === 'forced' && 'Scene cuts come from forced alignment of the narration.'}
        {source === 'transcribed' && 'Scene cuts come from a transcription of the narration.'}
        {source === 'manual' && 'Scene cuts were adjusted by hand.'}
        {source === 'scene' && 'Scene-by-scene voiceover: each scene lasts as long as its own audio.'}{' '}
        The video runs for the whole narration ({tc(total)}), so nothing is cut off.
      </Notice>

      {mode === 'full' && full && <audio ref={audio} src={full.url} controls preload="metadata" className="h-9 w-full" />}

      {mode === 'full' && (
        <Panel className="grid gap-2 p-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <ProviderPicker capability="align" value={aligner} onChange={setAligner} label="Re-time scenes with" />
          <Button icon={<Wand2 className="size-4" />} onClick={realign}>
            Re-align
          </Button>
        </Panel>
      )}
      {error && <Notice tone="error">{error}</Notice>}

      <ol className="space-y-2">
        {scenes.map((s, i) => {
          const img = asset(s.mediaType === 'video' && s.videoAssetId ? s.videoAssetId : s.imageAssetId);
          const end = i < starts.length - 1 ? starts[i + 1] : total;
          return (
            <li key={s.id} className="flex gap-3 rounded-lg border border-line bg-panel p-2.5">
              <div className="aspect-[9/16] w-14 shrink-0 overflow-hidden rounded border border-line bg-base">
                {img && (img.kind.includes('video') ? <video src={img.url} muted className="size-full object-cover" /> : <img src={img.url} alt="" className="size-full object-cover" />)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm">{s.dialogue}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="tc text-sm">
                    {tc(starts[i], 2)} to {tc(end, 2)}
                  </span>
                  <span className="tc text-xs text-muted">{(end - starts[i]).toFixed(1)} s</span>
                  <Button size="sm" variant="quiet" aria-label={`Play scene ${i + 1}`} icon={<Play className="size-3.5" />} onClick={() => playScene(i)} />
                  {mode === 'full' && i > 0 && (
                    <span className="ml-auto flex items-center gap-1">
                      <Button size="sm" aria-label="Start earlier" icon={<Minus className="size-3.5" />} onClick={() => setStarts(starts.map((x, k) => (k === i ? Math.max(starts[i - 1] + 0.2, x - 0.1) : x)))} />
                      <Button size="sm" aria-label="Start later" icon={<Plus className="size-3.5" />} onClick={() => setStarts(starts.map((x, k) => (k === i ? Math.min((starts[i + 1] ?? total) - 0.2, x + 0.1) : x)))} />
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {changed && (
        <div className="flex gap-2">
          <Button variant="primary" busy={saving} onClick={save}>
            Save scene timing
          </Button>
          <Button onClick={() => setStarts(scenes.map((s) => s.startTime ?? 0))}>Undo changes</Button>
        </div>
      )}
      <StageFooter stage="align" next="storyboard" canApprove={!changed} />
    </div>
  );
}
