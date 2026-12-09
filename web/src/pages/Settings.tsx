import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button, Field, Input, Notice, Panel, Select, Spinner, Toggle, Slider } from '../components/ui';

interface KeyStatus {
  configured: boolean;
  source: 'env' | 'settings' | null;
  hint: string | null;
}
interface SettingsData {
  settings: {
    openaiTextModel: string;
    openaiImageModel: string;
    imageSize: string;
    imageQuality: string;
    elevenModel: string;
    testMode: boolean;
    wordsPerSecond: number;
  };
  keys: { openai: KeyStatus; elevenlabs: KeyStatus };
  system: { ffmpeg: string | null; ffprobe: string | null };
}

export function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState<{ text: string[]; image: string[]; voice: { id: string; name: string }[] }>({ text: [], image: [], voice: [] });

  const load = () => api.get<SettingsData>('/api/settings').then(setData).catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
  }, []);

  async function save(patch: Partial<SettingsData['settings']>) {
    setError('');
    try {
      const r = await api.put('/api/settings', patch);
      setData((d) => (d ? { ...d, settings: r.settings } : d));
      setSaved('Settings saved');
      setTimeout(() => setSaved(''), 1800);
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (!data) return <main className="mx-auto max-w-3xl px-3 py-8">{error ? <Notice tone="error">{error}</Notice> : <Spinner />}</main>;
  const s = data.settings;

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-3 py-5 sm:px-5 sm:py-8">
      <h1 className="wide text-2xl font-semibold">Settings</h1>
      {error && <Notice tone="error">{error}</Notice>}

      <Panel className="space-y-4 p-4">
        <h2 className="font-semibold">API keys</h2>
        <p className="text-sm text-muted">
          Keys are encrypted and kept on the server. They are never sent back to this page, written to logs or stored in the code.
        </p>
        <KeyRow
          provider="openai"
          title="OpenAI"
          purpose="Script analysis and scene images"
          status={data.keys.openai}
          onChanged={load}
          onModels={(text, image) => setModels((m) => ({ ...m, text, image }))}
        />
        <KeyRow provider="elevenlabs" title="ElevenLabs" purpose="Voiceover and timing" status={data.keys.elevenlabs} onChanged={load} />
      </Panel>

      <Panel className="space-y-4 p-4">
        <h2 className="font-semibold">Models</h2>
        <p className="text-sm text-muted">Model names change over time, so every model here is editable. Testing your OpenAI key fills the suggestions with models your account can use.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <ModelInput label="Script analysis model" value={s.openaiTextModel} options={models.text} onSave={(v) => save({ openaiTextModel: v })} />
          <ModelInput label="Image model" value={s.openaiImageModel} options={models.image} onSave={(v) => save({ openaiImageModel: v })} />
          <Field label="Image size" hint="Frames are cropped to the video format, so portrait sizes suit reels best.">
            <Select value={s.imageSize} onChange={(e) => save({ imageSize: e.target.value })}>
              <option value="1024x1536">1024 × 1536 portrait (all GPT image models)</option>
              <option value="1152x2048">1152 × 2048 true 9:16 (gpt-image-2 and newer)</option>
              <option value="1024x1024">1024 × 1024 square</option>
              <option value="1536x1024">1536 × 1024 landscape</option>
              <option value="auto">Auto</option>
            </Select>
          </Field>
          <Field label="Image quality">
            <Select value={s.imageQuality} onChange={(e) => save({ imageQuality: e.target.value })}>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low (cheapest)</option>
              <option value="auto">Auto</option>
            </Select>
          </Field>
          <ModelInput label="ElevenLabs model" value={s.elevenModel} options={[]} onSave={(v) => save({ elevenModel: v })} />
          <Slider
            label="Speaking rate for estimates"
            value={s.wordsPerSecond}
            min={1.5}
            max={4}
            step={0.1}
            format={(v) => `${v.toFixed(1)} words/s`}
            onChange={(v) => setData({ ...data, settings: { ...s, wordsPerSecond: v } })}
          />
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={() => save({ wordsPerSecond: s.wordsPerSecond })}>
            Save speaking rate
          </Button>
        </div>
      </Panel>

      <Panel className="space-y-3 p-4">
        <h2 className="font-semibold">Test mode</h2>
        <Toggle
          checked={s.testMode}
          onChange={(v) => save({ testMode: v })}
          label="Use offline test generators instead of OpenAI and ElevenLabs"
          hint="Makes placeholder frames and beep tracks with real timing, so you can try every stage, the timeline and MP4 export without spending credits. Turn it off for real reels."
        />
      </Panel>

      <Panel className="space-y-2 p-4">
        <h2 className="font-semibold">Server</h2>
        <SystemRow ok={!!data.system.ffmpeg} label="FFmpeg" value={data.system.ffmpeg ?? 'Not found: rendering and audio editing will fail'} />
        <SystemRow ok={!!data.system.ffprobe} label="FFprobe" value={data.system.ffprobe ?? 'Not found'} />
      </Panel>
      {saved && <p className="fixed right-4 bottom-4 rounded-md bg-ok px-3 py-2 text-sm text-[#0d1f13]">{saved}</p>}
    </main>
  );
}

function SystemRow({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <p className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" />}
      <span className="w-16 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 break-words">{value}</span>
    </p>
  );
}

function ModelInput({ label, value, options, onSave }: { label: string; value: string; options: string[]; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const listId = `dl-${label.replace(/\W/g, '')}`;
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input list={listId} value={v} onChange={(e) => setV(e.target.value)} />
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
        <Button size="md" disabled={v === value || !v.trim()} onClick={() => onSave(v.trim())}>
          Save
        </Button>
      </div>
    </Field>
  );
}

function KeyRow({
  provider,
  title,
  purpose,
  status,
  onChanged,
  onModels,
}: {
  provider: 'openai' | 'elevenlabs';
  title: string;
  purpose: string;
  status: KeyStatus;
  onChanged: () => void;
  onModels?: (text: string[], image: string[]) => void;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'remove'>('');
  const [result, setResult] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  function describe(v: any) {
    if (provider === 'openai') {
      onModels?.(v.textModels ?? [], v.imageModels ?? []);
      const warn = [!v.textModelAvailable && 'the analysis model', !v.imageModelAvailable && 'the image model'].filter(Boolean);
      return `Connected. ${v.modelCount} models available.${warn.length ? ` Not found on your account: ${warn.join(' and ')}. Pick one from the suggestions below.` : ''}`;
    }
    return v.characterLimit
      ? `Connected (${v.tier}). ${v.characterCount?.toLocaleString()} of ${v.characterLimit?.toLocaleString()} characters used this period.`
      : 'Connected.';
  }

  async function run(kind: 'save' | 'test' | 'remove') {
    setBusy(kind);
    setResult(null);
    try {
      if (kind === 'test') {
        const v = await api.post(`/api/settings/test/${provider}`);
        setResult({ tone: 'ok', text: describe(v) });
      } else {
        const r = await api.put('/api/settings/keys', { provider, key: kind === 'remove' ? '' : key });
        setKey('');
        setResult({ tone: 'ok', text: kind === 'remove' ? 'Key removed.' : `Saved. ${describe(r.validation)}` });
        onChanged();
      }
    } catch (e) {
      setResult({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-2 border-t border-line pt-4 first-of-type:border-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-medium">{title}</h3>
        <span className="text-sm text-muted">{purpose}</span>
        <span className={status.configured ? 'ml-auto text-sm text-ok' : 'ml-auto text-sm text-muted'}>
          {status.configured ? `Set ${status.hint}${status.source === 'env' ? ' (from server environment)' : ''}` : 'Not set'}
        </span>
      </div>
      {status.source !== 'env' && (
        <div className="flex gap-2">
          <Input
            type="password"
            autoComplete="off"
            placeholder={status.configured ? 'Paste a new key to replace it' : `Paste your ${title} API key`}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button variant="primary" busy={busy === 'save'} disabled={!key.trim()} onClick={() => run('save')}>
            Save
          </Button>
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" busy={busy === 'test'} disabled={!status.configured} onClick={() => run('test')}>
          Test connection
        </Button>
        {status.configured && status.source !== 'env' && (
          <Button size="sm" variant="danger" busy={busy === 'remove'} onClick={() => run('remove')}>
            Remove key
          </Button>
        )}
      </div>
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </div>
  );
}
