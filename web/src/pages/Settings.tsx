import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button, Notice, Panel, Spinner, Toggle, Slider } from '../components/ui';
import { BackupPanel } from '../components/BackupPanel';

interface SettingsData {
  settings: { freeOnly: boolean; offlineMode: boolean; testMode: boolean; wordsPerSecond: number };
  system: { ffmpeg: string | null; ffprobe: string | null; cpus: number; ramGb: number; diskFreeGb: number | null; gpu: string | null; platform: string; node: string; dataDir: string };
}

export function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [error, setError] = useState('');
  const [wps, setWps] = useState(2.6);

  useEffect(() => {
    api
      .get<SettingsData>('/api/settings')
      .then((d) => {
        setData(d);
        setWps(d.settings.wordsPerSecond);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  async function save(patch: Partial<SettingsData['settings']>) {
    setError('');
    try {
      const r = await api.put('/api/settings', patch);
      setData((d) => (d ? { ...d, settings: r.settings } : d));
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (!data) return <main className="mx-auto max-w-3xl px-3 py-8">{error ? <Notice tone="error">{error}</Notice> : <Spinner />}</main>;
  const s = data.settings;
  const sys = data.system;

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-3 py-5 sm:px-5 sm:py-8">
      <h1 className="wide text-2xl font-semibold">Settings</h1>
      {error && <Notice tone="error">{error}</Notice>}

      <Panel className="space-y-4 p-4">
        <h2 className="font-semibold">Spending and connections</h2>
        <Toggle
          checked={s.freeOnly}
          onChange={(v) => {
            if (!v && !confirm('Turn off Free-only mode? Paid providers will still ask you to approve every cost before running.')) return;
            save({ freeOnly: v });
          }}
          label="Free-only mode"
          hint="On by default. The server refuses every paid AI request, even if a paid key is saved. With it off, each paid request shows its estimated cost and waits for your approval."
        />
        <Toggle
          checked={s.offlineMode}
          onChange={(v) => save({ offlineMode: v })}
          label="Offline mode"
          hint="No network AI at all. Script splitting, Piper voices, local Stable Diffusion, uploads, timeline, captions and MP4 export keep working."
        />
        <Toggle
          checked={s.testMode}
          onChange={(v) => save({ testMode: v })}
          label="Test mode"
          hint="Replaces image and voice generation with placeholder frames and a beep track that has real word timing, so you can try the whole workflow at no cost. Turn off for real reels."
        />
        <p className="text-sm">
          API keys and provider choices live on the{' '}
          <Link to="/providers" className="text-tungsten underline underline-offset-2">
            AI providers
          </Link>{' '}
          page.
        </p>
      </Panel>

      <Panel className="space-y-3 p-4">
        <h2 className="font-semibold">Narration timing</h2>
        <Slider label="Speaking rate used for estimates" value={wps} min={1.5} max={4} step={0.1} format={(v) => `${v.toFixed(1)} words/s`} onChange={setWps} />
        <p className="text-xs text-muted">Only used to estimate scene length before a voiceover exists. Real timing always comes from the audio.</p>
        <Button size="sm" disabled={wps === s.wordsPerSecond} onClick={() => save({ wordsPerSecond: wps })}>
          Save speaking rate
        </Button>
      </Panel>


      <BackupPanel />

      <Panel className="space-y-2 p-4">
        <h2 className="font-semibold">This server</h2>
        <SystemRow ok={!!sys.ffmpeg} label="FFmpeg" value={sys.ffmpeg ?? 'Not found: rendering and audio editing will fail'} />
        <SystemRow ok={!!sys.ffprobe} label="FFprobe" value={sys.ffprobe ?? 'Not found'} />
        <SystemRow ok label="CPU" value={`${sys.cpus} cores, ${sys.ramGb} GB RAM, ${sys.platform}`} />
        <SystemRow ok={(sys.diskFreeGb ?? 10) > 2} label="Disk" value={sys.diskFreeGb == null ? 'Unknown' : `${sys.diskFreeGb} GB free (${sys.dataDir})`} />
        <SystemRow ok={!!sys.gpu} label="GPU" value={sys.gpu ?? 'No NVIDIA GPU found. Local image models (Stable Diffusion) need one; everything else runs on CPU.'} />
        <p className="pt-1 text-xs text-muted">
          Minimum for editing and export: 2 CPU cores, 2 GB RAM, FFmpeg. A 60 s 1080p reel renders in roughly 1–4 minutes on 2 cores. Piper voices run on CPU. Local image generation needs an NVIDIA GPU with about 8 GB VRAM.
        </p>
      </Panel>
    </main>
  );
}

function SystemRow({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <p className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-tungsten" />}
      <span className="w-16 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-words">{value}</span>
    </p>
  );
}
