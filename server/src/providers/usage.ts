import { prisma } from '../db.js';
import { id } from '../lib/crypto.js';

export async function recordUsage(e: {
  provider: string;
  capability: string;
  model?: string;
  projectId?: string | null;
  units?: number;
  unitLabel?: string;
  estCostUsd?: number;
  free: boolean;
  status: 'ok' | 'error' | 'blocked';
  note?: string;
}) {
  await prisma.usageEntry.create({
    data: {
      id: id('use_'),
      provider: e.provider,
      capability: e.capability,
      model: e.model ?? '',
      projectId: e.projectId ?? null,
      units: e.units ?? 0,
      unitLabel: e.unitLabel ?? '',
      estCostUsd: e.estCostUsd ?? 0,
      free: e.free,
      status: e.status,
      note: (e.note ?? '').slice(0, 500),
    },
  });
}

function utcDayStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Neurons this app used today (UTC day), from the local ledger. */
export async function localNeuronsToday(provider: string) {
  const rows = await prisma.usageEntry.findMany({
    where: { provider, status: 'ok', unitLabel: 'neurons', createdAt: { gte: utcDayStart() } },
    select: { units: true },
  });
  return rows.reduce((a, r) => a + r.units, 0);
}

export async function usageSummary(days = 30) {
  const since = new Date(Date.now() - days * 86400_000);
  const rows = await prisma.usageEntry.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' } });
  const byProvider: Record<string, { calls: number; errors: number; blocked: number; paidUsd: number; freeCalls: number }> = {};
  for (const r of rows) {
    const p = (byProvider[r.provider] ??= { calls: 0, errors: 0, blocked: 0, paidUsd: 0, freeCalls: 0 });
    if (r.status === 'ok') {
      p.calls++;
      if (r.free) p.freeCalls++;
      else p.paidUsd += r.estCostUsd;
    } else if (r.status === 'error') p.errors++;
    else p.blocked++;
  }
  return { since: since.toISOString(), byProvider, recent: rows.slice(0, 100) };
}
