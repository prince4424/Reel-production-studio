import { AppError } from '../lib/errors.js';
import { redact } from '../lib/logger.js';
import { getSettings } from '../services/settings.js';
import { getSecret } from '../services/settings.js';
import { ADAPTERS, getProviderConfigs, isConfigured, supports, getAdapter } from './registry.js';
import { recordUsage } from './usage.js';
import { QuotaExceededError, type Capability, type CostEstimate, type Ctx, type ProviderAdapter, type ProviderConfig } from './types.js';

export interface PaidApproval {
  provider: string;
  /** Largest cost (USD) the user agreed to for this request */
  maxUsd: number;
}

/**
 * Free-first rule, enforced here on the server:
 * free = runs locally / anonymous free tier, or an account the user marked as a
 * hard-stopping free plan. Everything else is paid and needs explicit approval,
 * and is refused outright while Free-only mode is on.
 */
export function isEffectivelyFree(a: ProviderAdapter, config: ProviderConfig, secret: string) {
  if (a.meta.pricing === 'free') return true;
  if (a.meta.pricing === 'paid') return false;
  if (a.meta.id === 'pollinations' && !secret) return true;
  return config.accountPlan === 'free';
}

export interface RouteOptions<T> {
  capability: Capability;
  projectId?: string | null;
  /** Use this provider (still subject to free-only / approval rules) */
  provider?: string;
  approval?: PaidApproval;
  /** Try other free providers when the chosen one is out of quota or failing */
  allowFallback?: boolean;
  estimateInput: Parameters<ProviderAdapter['estimateCost']>[1];
  signal?: AbortSignal;
  run: (adapter: ProviderAdapter, ctx: Ctx) => Promise<{ result: T; model?: string; units?: number }>;
}

export interface RouteResult<T> {
  result: T;
  provider: string;
  providerName: string;
  model: string;
  free: boolean;
  estimate: CostEstimate;
  attempts: { provider: string; outcome: string }[];
}

export interface Candidate {
  adapter: ProviderAdapter;
  config: ProviderConfig;
  secret: string;
  free: boolean;
  configured: boolean;
  blockedReason: string | null;
}

/** Providers for a capability in the order the router would try them, with why each is (not) usable. */
export async function listCandidates(capability: Capability): Promise<Candidate[]> {
  const settings = await getSettings();
  const configs = await getProviderConfigs();
  const out: Candidate[] = [];
  for (const a of ADAPTERS) {
    if (!supports(a, capability)) continue;
    const config = configs[a.meta.id];
    const secret = a.meta.secret ? await getSecret(a.meta.secret) : '';
    const free = isEffectivelyFree(a, config, secret);
    const configured = isConfigured(a, config, secret);
    let blockedReason: string | null = null;
    if (settings.testMode && a.meta.id !== 'test' && (capability === 'image' || capability === 'voice')) blockedReason = 'Test mode is on';
    else if (!settings.testMode && a.meta.id === 'test') blockedReason = 'Only used in Test mode';
    else if (settings.offlineMode && !a.meta.local) blockedReason = 'Offline mode: network providers are off';
    else if (!config.enabled && a.meta.id !== 'test') blockedReason = 'Disabled in AI Providers';
    else if (!configured) blockedReason = 'Not set up';
    else if (!free && settings.freeOnly) blockedReason = 'Paid: blocked by Free-only mode';
    out.push({ adapter: a, config, secret, free, configured, blockedReason });
  }
  // Free before paid, then by priority.
  return out.sort((x, y) => Number(y.free) - Number(x.free) || x.config.priority - y.config.priority);
}

/**
 * Runs the same free-only / approval checks as `route` without calling the provider,
 * so a request can be refused (or an approval asked for) before a background job starts.
 */
export async function preflight(opts: {
  capability: Capability;
  provider?: string;
  approval?: PaidApproval;
  estimateInput: RouteOptions<unknown>['estimateInput'];
}) {
  const settings = await getSettings();
  const all = await listCandidates(opts.capability);
  if (!opts.provider) {
    if (!all.some((c) => !c.blockedReason && c.free)) {
      const reasons = all.map((c) => `${c.adapter.meta.name}: ${c.blockedReason ?? 'available'}`).join('; ');
      throw new AppError(503, `No free ${opts.capability} provider is available. ${reasons}. You can upload your own file instead.`, 'no_provider');
    }
    return { free: true, estimate: { usd: 0, units: 0, unitLabel: '' } as CostEstimate };
  }
  const c = all.find((x) => x.adapter.meta.id === opts.provider);
  if (!c) throw new AppError(400, `Provider "${opts.provider}" cannot do ${opts.capability}.`);
  const estimate = c.adapter.estimateCost(opts.capability, opts.estimateInput, { config: c.config, secret: c.secret });
  if (c.blockedReason) {
    if (!c.free && settings.freeOnly) {
      await recordUsage({ provider: c.adapter.meta.id, capability: opts.capability, free: false, status: 'blocked', estCostUsd: estimate.usd, note: 'Free-only mode' });
      throw new AppError(403, `${c.adapter.meta.name} is a paid provider and Free-only mode is on. Turn Free-only mode off in Settings to use it.`, 'free_only_blocked');
    }
    throw new AppError(409, `${c.adapter.meta.name}: ${c.blockedReason}.`, 'provider_unavailable');
  }
  if (!c.free) {
    const ok = opts.approval && opts.approval.provider === c.adapter.meta.id && opts.approval.maxUsd + 1e-9 >= estimate.usd;
    if (!ok) {
      throw new AppError(402, `${c.adapter.meta.name} is paid. Estimated cost: $${estimate.usd.toFixed(3)}. Approve to continue.`, 'approval_required', {
        provider: c.adapter.meta.id,
        providerName: c.adapter.meta.name,
        estimate,
      });
    }
  }
  return { free: c.free, estimate };
}

export async function route<T>(opts: RouteOptions<T>): Promise<RouteResult<T>> {
  const settings = await getSettings();
  const all = await listCandidates(opts.capability);
  const attempts: { provider: string; outcome: string }[] = [];

  let order: Candidate[];
  if (opts.provider) {
    const chosen = all.find((c) => c.adapter.meta.id === opts.provider);
    if (!chosen) throw new AppError(400, `Provider "${opts.provider}" cannot do ${opts.capability}.`);
    const fallbacks = opts.allowFallback ? all.filter((c) => c !== chosen && c.free && !c.blockedReason) : [];
    order = [chosen, ...fallbacks];
  } else {
    order = all.filter((c) => !c.blockedReason);
    // Paid providers only ever run when explicitly chosen.
    order = order.filter((c) => c.free);
  }

  if (!order.length) {
    const reasons = all.map((c) => `${c.adapter.meta.name}: ${c.blockedReason ?? 'available'}`).join('; ');
    throw new AppError(503, `No free ${opts.capability} provider is available. ${reasons}. You can upload your own file instead.`, 'no_provider');
  }

  for (const c of order) {
    const a = c.adapter;
    const ctx: Ctx = { config: c.config, secret: c.secret, signal: opts.signal };
    const estimate = a.estimateCost(opts.capability, opts.estimateInput, ctx);
    const base = { provider: a.meta.id, capability: opts.capability, projectId: opts.projectId ?? null, free: c.free };

    if (c.blockedReason) {
      if (!c.free && settings.freeOnly) {
        await recordUsage({ ...base, status: 'blocked', estCostUsd: estimate.usd, note: 'Free-only mode' });
        throw new AppError(403, `${a.meta.name} is a paid provider and Free-only mode is on. Turn Free-only mode off in Settings to use it.`, 'free_only_blocked');
      }
      throw new AppError(409, `${a.meta.name}: ${c.blockedReason}.`, 'provider_unavailable');
    }

    if (!c.free) {
      const ok = opts.approval && opts.approval.provider === a.meta.id && opts.approval.maxUsd + 1e-9 >= estimate.usd;
      if (!ok) {
        await recordUsage({ ...base, status: 'blocked', estCostUsd: estimate.usd, note: 'Waiting for approval' });
        throw new AppError(402, `${a.meta.name} is paid. Estimated cost: $${estimate.usd.toFixed(3)}. Approve to continue.`, 'approval_required', {
          provider: a.meta.id,
          providerName: a.meta.name,
          estimate,
        });
      }
    }

    try {
      const out = await opts.run(a, ctx);
      const units = out.units ?? estimate.freeUnits ?? estimate.units;
      await recordUsage({ ...base, status: 'ok', model: out.model ?? '', units, unitLabel: estimate.unitLabel, estCostUsd: c.free ? 0 : estimate.usd });
      attempts.push({ provider: a.meta.id, outcome: 'ok' });
      return { result: out.result, provider: a.meta.id, providerName: a.meta.name, model: out.model ?? '', free: c.free, estimate, attempts };
    } catch (e: any) {
      if (opts.signal?.aborted) throw e;
      const msg = redact(e?.message ?? e);
      await recordUsage({ ...base, status: 'error', note: msg });
      attempts.push({ provider: a.meta.id, outcome: msg });
      const isQuota = e instanceof QuotaExceededError;
      const last = c === order[order.length - 1];
      // An explicitly chosen paid provider never falls through silently.
      if (last || (!c.free && opts.provider === a.meta.id && !isQuota)) {
        if (attempts.length > 1) {
          throw new AppError(isQuota ? 429 : 502, `All providers failed. ${attempts.map((t) => `${getAdapter(t.provider)?.meta.name}: ${t.outcome}`).join(' | ')}`, 'all_failed');
        }
        throw isQuota ? new AppError(429, msg, 'quota') : e;
      }
    }
  }
  throw new AppError(502, 'No provider could complete the request.');
}
