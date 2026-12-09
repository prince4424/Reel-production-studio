import { create } from 'zustand';
import { CircleDollarSign } from 'lucide-react';
import { ApiError } from '../lib/api';
import { Button } from './ui';

export interface Approval {
  provider: string;
  maxUsd: number;
}

interface Pending {
  providerName: string;
  usd: number;
  units: number;
  unitLabel: string;
  note?: string;
  resolve: (ok: boolean) => void;
}

const useApprovalStore = create<{ pending: Pending | null; set: (p: Pending | null) => void }>((set) => ({
  pending: null,
  set: (pending) => set({ pending }),
}));

/**
 * Runs a request; if the server answers "approval_required" it shows the estimated
 * cost and, only after the user taps Approve, repeats the request with that approval.
 * Returns undefined if the user declines.
 */
export async function withApproval<T>(fn: (approval?: Approval) => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'approval_required') throw e;
    const d = e.details ?? {};
    const ok = await new Promise<boolean>((resolve) =>
      useApprovalStore.getState().set({
        providerName: d.providerName ?? d.provider,
        usd: d.estimate?.usd ?? 0,
        units: d.estimate?.units ?? 0,
        unitLabel: d.estimate?.unitLabel ?? '',
        note: d.estimate?.note,
        resolve,
      }),
    );
    useApprovalStore.getState().set(null);
    if (!ok) return undefined;
    return fn({ provider: d.provider, maxUsd: Math.ceil((d.estimate?.usd ?? 0) * 1000) / 1000 + 0.0005 });
  }
}

export function ApprovalDialog() {
  const pending = useApprovalStore((s) => s.pending);
  if (!pending) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-3 sm:place-items-center" role="dialog" aria-modal="true" aria-labelledby="approval-title">
      <div className="w-full max-w-sm rounded-lg border border-line bg-panel p-4">
        <div className="mb-3 flex items-center gap-2">
          <CircleDollarSign className="size-5 text-tungsten" />
          <h2 id="approval-title" className="font-semibold">
            Paid request
          </h2>
        </div>
        <p className="text-sm">
          <b>{pending.providerName}</b> will charge your account for this.
        </p>
        <p className="tc my-3 text-3xl font-semibold">≈ ${pending.usd.toFixed(3)}</p>
        <p className="text-sm text-muted">
          {pending.units ? `${pending.units.toLocaleString()} ${pending.unitLabel}. ` : ''}
          {pending.note}
        </p>
        <p className="mt-2 text-xs text-muted">This is an estimate. The provider's own bill is final. Nothing is sent until you approve.</p>
        <div className="mt-4 flex gap-2">
          <Button className="flex-1" onClick={() => pending.resolve(false)}>
            Cancel
          </Button>
          <Button variant="primary" className="flex-1" onClick={() => pending.resolve(true)}>
            Approve ${pending.usd.toFixed(3)}
          </Button>
        </div>
      </div>
    </div>
  );
}
