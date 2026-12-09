import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { ago } from '../lib/format';
import { Button, Field, Input, Notice, Panel, Select, Spinner, Toggle } from '../components/ui';

interface ProviderRow {
  meta: {
    id: string;
    name: string;
    capabilities: string[];
    pricing: 'free' | 'free_tier' | 'paid';
    local: boolean;
    secret?: string;
    secretOptional?: boolean;
    website: string;
    docs: string;
    freeOffer: string;
    commercialUse: string;
    quotaCheck: string;
    notes?: string;
    fields?: { key: string; label: string; placeholder?: string; required?: boolean }[];
  };
  config: { enabled: boolean; accountPlan: 'free' | 'paid' | 'unknown'; priority: number; models: Record<string, string>; extra: Record<string, string> };
  secret: { configured: boolean; source: string | null; hint: string | null } | null;
  lastCheck: { ok: boolean; detail: string; quota: { verified: boolean; text: string; checkedAt: string } | null; checkedAt: string } | null;
}

interface WebRow {
  id: string;
  name: string;
  kind: string;
  url: string;
  freeUse: string;
  api: string;
  durations: string;
  watermark: string;
  commercial: string;
}

const CAP_LABEL: Record<string, string> = { text: 'Script analysis', image: 'Images', video: 'Video', voice: 'Voice', align: 'Timing' };

export function ProvidersPage() {
  const [data, setData] = useState<{ providers: ProviderRow[]; routing: Record<string, any[]>; web: WebRow[]; settings: { freeOnly: boolean; offlineMode: boolean; testMode: boolean } } | null>(null);
  const [error, setError] = useState('');
  const load = () => api.get('/api/providers').then(setData).catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
  }, []);

  if (!data) return <main className="mx-auto max-w-4xl px-3 py-8">{error ? <Notice tone="error">{error}</Notice> : <Spinner />}</main>;

  return (
    <main className="mx-auto max-w-4xl space-y-5 px-3 py-5 sm:px-5 sm:py-8">
      <div>
        <h1 className="wide text-2xl font-semibold">AI providers</h1>
        <p className="mt-1 text-sm text-muted">Every provider is optional. Without any of them you can still upload your own images, video and voiceover, edit and export.</p>
      </div>
      <Notice tone={data.settings.freeOnly ? 'ok' : 'warn'}>
        <span className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" />
          <span>
            {data.settings.freeOnly
              ? 'Free-only mode is on: the server refuses every paid request.'
              : 'Free-only mode is off: paid providers can run, but only after you approve the estimated cost each time.'}{' '}
            {data.settings.offlineMode && 'Offline mode is on: only local tools run. '}
            Change this in Settings.
          </span>
        </span>
      </Notice>

      <Panel className="p-4">
        <h2 className="mb-2 font-semibold">Order used for automatic choices</h2>
        <p className="mb-3 text-sm text-muted">Free options first, then by priority. Paid providers never run automatically: you pick them per request and approve the cost.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(data.routing).map(([cap, list]) => (
            <div key={cap}>
              <h3 className="mb-1 text-sm font-medium">{CAP_LABEL[cap]}</h3>
              <ol className="space-y-0.5 text-sm">
                {list.map((r: any, i: number) => (
                  <li key={r.id} className={clsx('flex gap-2', r.blockedReason && 'text-muted')}>
                    <span className="tc w-4 text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {r.name} <span className={r.free ? 'text-ok' : 'text-tungsten'}>{r.free ? 'free' : 'paid'}</span>
                    </span>
                    {r.blockedReason && <span className="truncate text-xs">{r.blockedReason}</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </Panel>

      {data.providers
        .filter((p) => p.meta.id !== 'test')
        .map((p) => (
          <ProviderCard key={p.meta.id} row={p} onChanged={load} />
        ))}

      <Panel className="p-4">
        <h2 className="mb-1 font-semibold">Website generators (manual)</h2>
        <p className="mb-3 text-sm text-muted">
          None of these offers a free video API. Use their websites: the Video step copies your prompts, opens the site, and attaches the clip you download to the scene. Free-use terms change often; check each site.
        </p>
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-normal">Provider</th>
                <th className="py-2 pr-3 font-normal">Official API</th>
                <th className="py-2 pr-3 font-normal">Free website use</th>
                <th className="py-2 pr-3 font-normal">Length</th>
                <th className="py-2 pr-3 font-normal">Watermark</th>
                <th className="py-2 font-normal">Commercial use</th>
              </tr>
            </thead>
            <tbody>
              {data.web.map((w) => (
                <tr key={w.id} className="border-b border-line/60 align-top">
                  <td className="py-2 pr-3">
                    <a href={w.url} target="_blank" rel="noreferrer" className="text-tungsten">
                      {w.name}
                    </a>
                  </td>
                  <td className="py-2 pr-3">{w.api}</td>
                  <td className="py-2 pr-3">{w.freeUse}</td>
                  <td className="py-2 pr-3">{w.durations}</td>
                  <td className="py-2 pr-3">{w.watermark}</td>
                  <td className="py-2">{w.commercial}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </main>
  );
}

function PricingBadge({ pricing, local }: { pricing: string; local: boolean }) {
  const label = local ? 'Local, free' : pricing === 'free' ? 'Free' : pricing === 'free_tier' ? 'Free allowance' : 'Paid';
  return <span className={clsx('rounded px-1.5 py-0.5 text-xs', pricing === 'paid' ? 'bg-tungsten/20 text-tungsten' : 'bg-ok/15 text-ok')}>{label}</span>;
}

function ProviderCard({ row, onChanged }: { row: ProviderRow; onChanged: () => void }) {
  const { meta, config } = row;
  const [key, setKey] = useState('');
  const [extra, setExtra] = useState(config.extra);
  const [models, setModels] = useState<Record<string, { id: string; name: string }[]>>({});
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<ProviderRow['lastCheck']>(row.lastCheck);
  const [error, setError] = useState('');
  const base = `/api/providers/${meta.id}`;

  async function patch(body: unknown) {
    setError('');
    try {
      await api.put(base, body);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function saveKey(value: string) {
    setBusy('key');
    try {
      await api.put(`${base}/secret`, { key: value });
      setKey('');
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }
  async function test() {
    setBusy('test');
    try {
      setResult(await api.post(`${base}/test`));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }
  async function loadModels(cap: string) {
    const r = await api.get(`${base}/models?cap=${cap}`).catch(() => ({ models: [] }));
    setModels((m) => ({ ...m, [cap]: r.models }));
  }

  const modelCaps = meta.capabilities.filter((c) => !['rules', 'estimate'].includes(meta.id) && c !== 'align' && !(meta.id === 'piper'));
  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{meta.name}</h2>
        <PricingBadge pricing={meta.pricing} local={meta.local} />
        <span className="text-xs text-muted">{meta.capabilities.map((c) => CAP_LABEL[c]).join(', ')}</span>
        <div className="ml-auto w-24">
          <Toggle checked={config.enabled} onChange={(v) => patch({ enabled: v })} label={config.enabled ? 'On' : 'Off'} />
        </div>
      </div>
      <p className="mt-2 text-sm">{meta.freeOffer}</p>
      {meta.notes && <p className="mt-1 text-sm text-muted">{meta.notes}</p>}
      <p className="mt-1 text-xs text-muted">Commercial use: {meta.commercialUse}</p>
      {(meta.website || meta.docs) && (
        <p className="mt-1 flex gap-3 text-xs">
          {meta.website && (
            <a className="inline-flex items-center gap-1 text-tungsten" href={meta.website} target="_blank" rel="noreferrer">
              Account <ExternalLink className="size-3" />
            </a>
          )}
          {meta.docs && (
            <a className="inline-flex items-center gap-1 text-tungsten" href={meta.docs} target="_blank" rel="noreferrer">
              Docs and pricing <ExternalLink className="size-3" />
            </a>
          )}
        </p>
      )}

      {config.enabled && meta.id !== 'rules' && meta.id !== 'estimate' && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          {meta.secret && (
            <Field
              label={`API key${meta.secretOptional ? ' (optional)' : ''}`}
              hint={row.secret?.configured ? `Saved ${row.secret.hint}${row.secret.source === 'env' ? ' from the server environment' : ''}. Keys never leave the server.` : 'Stored encrypted on the server.'}
            >
              {row.secret?.source !== 'env' && (
                <div className="flex gap-2">
                  <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={row.secret?.configured ? 'Paste to replace' : 'Paste key'} />
                  <Button variant="primary" busy={busy === 'key'} disabled={!key.trim()} onClick={() => saveKey(key)}>
                    Save
                  </Button>
                  {row.secret?.configured && (
                    <Button variant="danger" onClick={() => saveKey('')}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </Field>
          )}
          {meta.fields?.map((f) => (
            <Field key={f.key} label={f.label}>
              <Input
                value={extra[f.key] ?? ''}
                placeholder={f.placeholder}
                onChange={(e) => setExtra({ ...extra, [f.key]: e.target.value })}
                onBlur={() => extra[f.key] !== config.extra[f.key] && patch({ extra: { [f.key]: extra[f.key] ?? '' } })}
              />
            </Field>
          ))}
          {meta.pricing === 'free_tier' && (
            <Field label="Your plan with this provider" hint="Choose Free only if the account stops at its limit instead of billing you. Otherwise it is treated as paid.">
              <Select value={config.accountPlan} onChange={(e) => patch({ accountPlan: e.target.value })}>
                <option value="unknown">Not sure (treat as paid)</option>
                <option value="free">Free plan, cannot be billed</option>
                <option value="paid">Paid plan</option>
              </Select>
            </Field>
          )}
          {modelCaps.map((cap) => (
            <Field key={cap} label={`${CAP_LABEL[cap]} model`}>
              <div className="flex gap-2">
                <Input
                  list={`models-${meta.id}-${cap}`}
                  defaultValue={config.models[cap] ?? ''}
                  placeholder="Provider default"
                  onFocus={() => !models[cap] && loadModels(cap)}
                  onBlur={(e) => e.target.value !== (config.models[cap] ?? '') && patch({ models: { [cap]: e.target.value.trim() } })}
                />
                <datalist id={`models-${meta.id}-${cap}`}>
                  {(models[cap] ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </div>
            </Field>
          ))}
          <Field label="Priority (lower runs first)">
            <Input type="number" min={0} max={100} defaultValue={config.priority} onBlur={(e) => Number(e.target.value) !== config.priority && patch({ priority: Number(e.target.value) })} />
          </Field>
          <div className="flex items-center gap-3">
            <Button size="sm" busy={busy === 'test'} onClick={test}>
              Check connection and quota
            </Button>
            {result && <span className="text-xs text-muted">checked {ago(result.checkedAt)}</span>}
          </div>
          {result && (
            <Notice tone={result.ok ? 'ok' : 'error'}>
              {result.detail}
              {result.quota && <span className="mt-1 block">{result.quota.verified ? result.quota.text : `${result.quota.text}`}</span>}
              {result.ok && !result.quota && <span className="mt-1 block text-muted">Quota not verified. Check the provider account.</span>}
            </Notice>
          )}
        </div>
      )}
      {error && <Notice tone="error" className="mt-3">{error}</Notice>}
    </Panel>
  );
}
