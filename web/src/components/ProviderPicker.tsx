import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Select } from './ui';

export interface RouteOption {
  id: string;
  name: string;
  free: boolean;
  blockedReason: string | null;
}

let cache: { at: number; data: Record<string, RouteOption[]> } | null = null;

export function useRouting() {
  const [routing, setRouting] = useState<Record<string, RouteOption[]> | null>(cache?.data ?? null);
  useEffect(() => {
    if (cache && Date.now() - cache.at < 5000) return;
    api.get('/api/providers').then((d) => {
      cache = { at: Date.now(), data: d.routing };
      setRouting(d.routing);
    });
  }, []);
  return routing;
}

/** Provider choice for one capability: "Automatic (free first)" or a specific provider with its free/paid status. */
export function ProviderPicker({
  capability,
  value,
  onChange,
  label = 'Provider',
}: {
  capability: 'text' | 'image' | 'video' | 'voice' | 'align';
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const routing = useRouting();
  const options = routing?.[capability] ?? [];
  const current = options.find((o) => o.id === value);
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[13px] text-muted">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Automatic (free first)</option>
        {options.map((o) => (
          <option key={o.id} value={o.id} disabled={!!o.blockedReason && !(o.blockedReason.startsWith('Paid'))}>
            {o.name}, {o.free ? 'free' : 'paid'}
            {o.blockedReason ? ` (${o.blockedReason})` : ''}
          </option>
        ))}
      </Select>
      {current?.blockedReason && <span className="mt-1 block text-xs text-tungsten">{current.blockedReason}</span>}
    </label>
  );
}
