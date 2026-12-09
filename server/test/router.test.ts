import { describe, it, expect, beforeAll } from 'vitest';
import { updateSettings, setSecret } from '../src/services/settings.js';
import { updateProviderConfig } from '../src/providers/registry.js';
import { route, preflight, listCandidates } from '../src/providers/router.js';
import { prisma } from '../src/db.js';

const calls: string[] = [];
const run = async (a: any) => {
  calls.push(a.meta.id);
  return { result: a.meta.id };
};

describe('free-first router', () => {
  beforeAll(async () => {
    await updateSettings({ testMode: false, offlineMode: false, freeOnly: true });
    await setSecret('openai', 'sk-test-not-real-0000000000');
    await updateProviderConfig('openai', { enabled: true });
  });

  it('Free-only mode is on by default and technically refuses paid providers', async () => {
    await expect(
      route({ capability: 'image', provider: 'openai', estimateInput: { count: 1 }, run }),
    ).rejects.toMatchObject({ status: 403, code: 'free_only_blocked' });
    await expect(preflight({ capability: 'image', provider: 'openai', estimateInput: { count: 1 } })).rejects.toMatchObject({ status: 403 });
    // The adapter was never called
    expect(calls).not.toContain('openai');
    const blocked = await prisma.usageEntry.findFirst({ where: { provider: 'openai', status: 'blocked' } });
    expect(blocked?.note).toContain('Free-only');
  });

  it('a valid approval does not bypass Free-only mode', async () => {
    await expect(
      route({ capability: 'image', provider: 'openai', approval: { provider: 'openai', maxUsd: 100 }, estimateInput: { count: 1 }, run }),
    ).rejects.toMatchObject({ status: 403 });
    expect(calls).not.toContain('openai');
  });

  it('with Free-only off, paid requests need an approval that covers the estimate', async () => {
    await updateSettings({ freeOnly: false });
    await expect(route({ capability: 'image', provider: 'openai', estimateInput: { count: 1 }, run })).rejects.toMatchObject({ status: 402, code: 'approval_required' });
    await expect(
      route({ capability: 'image', provider: 'openai', approval: { provider: 'openai', maxUsd: 0.001 }, estimateInput: { count: 1 }, run }),
    ).rejects.toMatchObject({ status: 402 });
    expect(calls).not.toContain('openai');
    const ok = await route({ capability: 'image', provider: 'openai', approval: { provider: 'openai', maxUsd: 1 }, estimateInput: { count: 1 }, run });
    expect(ok.provider).toBe('openai');
    expect(ok.free).toBe(false);
    await updateSettings({ freeOnly: true });
  });

  it('automatic routing never picks a paid provider', async () => {
    await updateSettings({ freeOnly: false });
    const c = await listCandidates('text');
    expect(c[0].free).toBe(true);
    calls.length = 0;
    const r = await route({ capability: 'text', estimateInput: {}, run });
    expect(r.free).toBe(true);
    expect(calls).not.toContain('openai');
    await updateSettings({ freeOnly: true });
  });

  it('free-tier accounts count as free only when the user marks the plan free', async () => {
    await setSecret('elevenlabs', 'abc-not-a-real-key-123456');
    let c = (await listCandidates('voice')).find((x) => x.adapter.meta.id === 'elevenlabs')!;
    expect(c.free).toBe(false);
    expect(c.blockedReason).toContain('Free-only');
    await updateProviderConfig('elevenlabs', { accountPlan: 'free' });
    c = (await listCandidates('voice')).find((x) => x.adapter.meta.id === 'elevenlabs')!;
    expect(c.free).toBe(true);
    expect(c.blockedReason).toBeNull();
  });

  it('Offline mode blocks every network provider', async () => {
    await updateSettings({ offlineMode: true });
    const c = await listCandidates('text');
    for (const x of c) {
      if (!x.adapter.meta.local) expect(x.blockedReason).toContain('Offline');
    }
    expect(c.find((x) => x.adapter.meta.id === 'rules')?.blockedReason).toBeNull();
    await updateSettings({ offlineMode: false });
  });
});
