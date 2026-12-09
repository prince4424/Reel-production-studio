import { Router } from 'express';
import os from 'node:os';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { getSettings, updateSettings, secretStatus, setSecret, DEFAULTS, getJsonSetting, setJsonSetting } from '../services/settings.js';
import { ffmpegAvailable } from '../lib/ffmpeg.js';
import { badRequest, notFound } from '../lib/errors.js';
import { config } from '../config.js';
import { ADAPTERS, getAdapter, getProviderConfigs, providerContext, updateProviderConfig } from '../providers/registry.js';
import { listCandidates } from '../providers/router.js';
import { WEB_WORKFLOWS } from '../providers/webWorkflows.js';
import { usageSummary } from '../providers/usage.js';
import type { Capability } from '../providers/types.js';
import { redact } from '../lib/logger.js';

export const settingsRouter = Router();

function systemInfo() {
  let diskFreeGb: number | null = null;
  try {
    const s = fs.statfsSync(config.dataDir);
    diskFreeGb = Math.round(((s.bavail * s.bsize) / 1e9) * 10) / 10;
  } catch {
    /* unsupported */
  }
  const gpu = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader'], { encoding: 'utf8' });
  return {
    ...ffmpegAvailable(),
    cpus: os.cpus().length,
    ramGb: Math.round((os.totalmem() / 1e9) * 10) / 10,
    diskFreeGb,
    gpu: gpu.status === 0 ? gpu.stdout.trim() : null,
    platform: `${os.platform()} ${os.arch()}`,
    node: process.version,
    dataDir: config.dataDir,
  };
}

settingsRouter.get('/', async (_req, res) => {
  res.json({ settings: await getSettings(), defaults: DEFAULTS, system: systemInfo() });
});

const settingsPatch = z
  .object({ freeOnly: z.boolean(), offlineMode: z.boolean(), testMode: z.boolean(), wordsPerSecond: z.number().min(1).max(5) })
  .partial();

settingsRouter.put('/', async (req, res) => {
  const parsed = settingsPatch.safeParse(req.body);
  if (!parsed.success) throw badRequest('Invalid settings', parsed.error.issues);
  res.json({ settings: await updateSettings(parsed.data) });
});

// ---------------- Providers ----------------

export const providersRouter = Router();

providersRouter.get('/', async (_req, res) => {
  const configs = await getProviderConfigs();
  const checks = await getJsonSetting<Record<string, any>>('providerChecks', {});
  const providers = await Promise.all(
    ADAPTERS.map(async (a) => ({
      meta: a.meta,
      config: configs[a.meta.id],
      secret: a.meta.secret ? await secretStatus(a.meta.secret) : null,
      lastCheck: checks[a.meta.id] ?? null,
    })),
  );
  const routing: Record<string, any[]> = {};
  for (const cap of ['text', 'image', 'video', 'voice', 'align'] as Capability[]) {
    routing[cap] = (await listCandidates(cap)).map((c) => ({
      id: c.adapter.meta.id,
      name: c.adapter.meta.name,
      free: c.free,
      blockedReason: c.blockedReason,
    }));
  }
  res.json({ providers, routing, web: WEB_WORKFLOWS, settings: await getSettings() });
});

const configPatch = z
  .object({
    enabled: z.boolean(),
    accountPlan: z.enum(['free', 'paid', 'unknown']),
    priority: z.number().int().min(0).max(100),
    models: z.record(z.string(), z.string().max(200)),
    extra: z.record(z.string(), z.string().max(500)),
  })
  .partial();

providersRouter.put('/:id', async (req, res) => {
  const a = getAdapter(req.params.id);
  if (!a) throw notFound('Unknown provider');
  const parsed = configPatch.safeParse(req.body);
  if (!parsed.success) throw badRequest('Invalid provider settings', parsed.error.issues);
  const allowed = new Set((a.meta.fields ?? []).map((f) => f.key));
  if (parsed.data.extra) for (const k of Object.keys(parsed.data.extra)) if (!allowed.has(k)) throw badRequest(`Unknown field ${k}`);
  res.json({ config: await updateProviderConfig(a.meta.id, parsed.data) });
});

providersRouter.put('/:id/secret', async (req, res) => {
  const a = getAdapter(req.params.id);
  if (!a?.meta.secret) throw notFound('This provider has no key');
  const key = z.string().max(500).parse(req.body?.key ?? '');
  await setSecret(a.meta.secret, key);
  res.json({ secret: await secretStatus(a.meta.secret) });
});

async function saveCheck(id: string, value: unknown) {
  const checks = await getJsonSetting<Record<string, any>>('providerChecks', {});
  checks[id] = value;
  await setJsonSetting('providerChecks', checks);
}

/** Validates credentials and reads quota where the provider allows it. Never generates anything. */
providersRouter.post('/:id/test', async (req, res) => {
  const { adapter, ctx } = await providerContext(req.params.id).catch(() => {
    throw notFound('Unknown provider');
  });
  const checkedAt = new Date().toISOString();
  try {
    const r = await adapter.checkAvailability(ctx);
    let quota = null;
    if (adapter.getQuota) quota = await adapter.getQuota(ctx).catch((e) => ({ verified: false, text: `Quota check failed: ${redact(e.message)}`, checkedAt }));
    const value = { ok: true, detail: r.detail, quota, checkedAt };
    await saveCheck(adapter.meta.id, value);
    res.json(value);
  } catch (e: any) {
    const value = { ok: false, detail: redact(e.message), quota: null, checkedAt };
    await saveCheck(adapter.meta.id, value);
    res.json(value);
  }
});

providersRouter.get('/:id/models', async (req, res) => {
  const { adapter, ctx } = await providerContext(req.params.id).catch(() => {
    throw notFound('Unknown provider');
  });
  const cap = String(req.query.cap ?? adapter.meta.capabilities[0]) as Capability;
  res.json({ models: await adapter.getModels(cap, ctx).catch(() => []) });
});

providersRouter.get('/:id/voices', async (req, res) => {
  const { adapter, ctx } = await providerContext(req.params.id).catch(() => {
    throw notFound('Unknown provider');
  });
  if (!adapter.getVoices) throw badRequest('This provider has no voices');
  res.json({ voices: await adapter.getVoices(ctx) });
});

providersRouter.get('/usage/summary', async (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
  res.json(await usageSummary(days));
});
