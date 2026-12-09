import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { api, errorText } from '../lib/api';
import { ago } from '../lib/format';
import { Notice, Panel, Spinner } from '../components/ui';

interface Summary {
  since: string;
  byProvider: Record<string, { calls: number; errors: number; blocked: number; paidUsd: number; freeCalls: number }>;
  recent: { id: string; provider: string; capability: string; model: string; units: number; unitLabel: string; estCostUsd: number; free: boolean; status: string; note: string; createdAt: string }[];
}

export function UsagePage() {
  const [data, setData] = useState<Summary | null>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/api/providers/usage/summary?days=30').then(setData).catch((e) => setError(errorText(e)));
    api.get('/api/providers').then((d) => setProviders(d.providers)).catch(() => {});
  }, []);

  if (!data) return <main className="mx-auto max-w-4xl px-3 py-8">{error ? <Notice tone="error">{error}</Notice> : <Spinner />}</main>;
  const paidTotal = Object.values(data.byProvider).reduce((a, p) => a + p.paidUsd, 0);
  const name = (id: string) => providers.find((p) => p.meta.id === id)?.meta.name ?? id;

  return (
    <main className="mx-auto max-w-4xl space-y-5 px-3 py-5 sm:px-5 sm:py-8">
      <h1 className="wide text-2xl font-semibold">Cost and quota</h1>
      <div className="grid grid-cols-2 gap-3">
        <Panel className="p-4">
          <p className="text-sm text-muted">Estimated paid spend, last 30 days</p>
          <p className="tc text-3xl font-semibold">${paidTotal.toFixed(2)}</p>
        </Panel>
        <Panel className="p-4">
          <p className="text-sm text-muted">Paid requests blocked</p>
          <p className="tc text-3xl font-semibold">{Object.values(data.byProvider).reduce((a, p) => a + p.blocked, 0)}</p>
        </Panel>
      </div>

      <Panel className="p-4">
        <h2 className="mb-2 font-semibold">Free allowance and quota</h2>
        <ul className="divide-y divide-line text-sm">
          {providers
            .filter((p) => p.config.enabled && !p.meta.local && p.meta.id !== 'test')
            .map((p) => (
              <li key={p.meta.id} className="py-2">
                <div className="flex gap-2">
                  <span className="font-medium">{p.meta.name}</span>
                  <span className={clsx('text-xs', p.meta.pricing === 'paid' ? 'text-tungsten' : 'text-ok')}>{p.meta.pricing === 'paid' ? 'paid' : 'free allowance'}</span>
                </div>
                <p className="text-muted">
                  {p.lastCheck?.quota?.text ?? 'Quota not verified. Check the provider account.'}
                  {p.lastCheck && <> (last check {ago(p.lastCheck.checkedAt)})</>}
                </p>
              </li>
            ))}
        </ul>
        <p className="mt-2 text-xs text-muted">Run "Check connection and quota" on the AI providers page to refresh. Free generation is never unlimited: every provider has limits.</p>
      </Panel>

      <Panel className="p-4">
        <h2 className="mb-2 font-semibold">By provider</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="py-1 font-normal">Provider</th>
              <th className="py-1 text-right font-normal">Free</th>
              <th className="py-1 text-right font-normal">Paid est.</th>
              <th className="py-1 text-right font-normal">Failed</th>
              <th className="py-1 text-right font-normal">Blocked</th>
            </tr>
          </thead>
          <tbody className="tc">
            {Object.entries(data.byProvider).map(([id, p]) => (
              <tr key={id} className="border-t border-line">
                <td className="py-1.5">{name(id)}</td>
                <td className="py-1.5 text-right">{p.freeCalls}</td>
                <td className="py-1.5 text-right">${p.paidUsd.toFixed(3)}</td>
                <td className="py-1.5 text-right">{p.errors}</td>
                <td className="py-1.5 text-right">{p.blocked}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!Object.keys(data.byProvider).length && <p className="text-sm text-muted">No provider requests yet.</p>}
      </Panel>

      <Panel className="p-4">
        <h2 className="mb-2 font-semibold">Recent requests</h2>
        <ul className="divide-y divide-line text-sm">
          {data.recent.slice(0, 60).map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex flex-wrap gap-x-2">
                <span className={clsx('font-medium', r.status === 'error' && 'text-bad', r.status === 'blocked' && 'text-tungsten')}>{r.status === 'ok' ? 'Done' : r.status === 'error' ? 'Failed' : 'Blocked'}</span>
                <span>{name(r.provider)}</span>
                <span className="text-muted">{r.capability}</span>
                {r.model && <span className="text-muted">{r.model}</span>}
                <span className="tc ml-auto text-muted">{r.free ? 'free' : `$${r.estCostUsd.toFixed(3)}`}</span>
              </div>
              <p className="text-xs text-muted">
                {ago(r.createdAt)}
                {r.units ? `, ${Math.round(r.units).toLocaleString()} ${r.unitLabel}` : ''}
                {r.note ? `. ${r.note}` : ''}
              </p>
            </li>
          ))}
        </ul>
      </Panel>
    </main>
  );
}
