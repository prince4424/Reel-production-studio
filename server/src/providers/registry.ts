import type { Capability, ProviderAdapter, ProviderConfig } from './types.js';
import { rulesProvider, estimateProvider, testProvider, piperProvider } from './adapters/local.js';
import { cloudflareProvider } from './adapters/cloudflare.js';
import { pollinationsProvider, huggingfaceProvider, localSdProvider } from './adapters/community.js';
import { openaiProvider, elevenlabsProvider, veoProvider } from './adapters/premium.js';
import { getJsonSetting, getSecret, setJsonSetting } from '../services/settings.js';

export const ADAPTERS: ProviderAdapter[] = [
  rulesProvider,
  estimateProvider,
  piperProvider,
  localSdProvider,
  cloudflareProvider,
  pollinationsProvider,
  huggingfaceProvider,
  elevenlabsProvider,
  openaiProvider,
  veoProvider,
  testProvider,
];

export function getAdapter(id: string) {
  return ADAPTERS.find((a) => a.meta.id === id);
}

/** Defaults: free/local first. Paid providers start disabled. */
const DEFAULT_PRIORITY: Record<string, number> = {
  rules: 90,
  estimate: 90,
  piper: 10,
  localsd: 5,
  cloudflare: 20,
  pollinations: 30,
  huggingface: 40,
  elevenlabs: 15,
  openai: 60,
  veo: 60,
  test: 99,
};

export function defaultConfig(id: string): ProviderConfig {
  const a = getAdapter(id)!;
  return {
    enabled: a.meta.pricing !== 'paid' && id !== 'test',
    accountPlan: 'unknown',
    models: {},
    priority: DEFAULT_PRIORITY[id] ?? 50,
    extra: id === 'piper' ? { binary: 'piper', voicesDir: '' } : {},
  };
}

export async function getProviderConfigs(): Promise<Record<string, ProviderConfig>> {
  const saved = await getJsonSetting<Record<string, Partial<ProviderConfig>>>('providers', {});
  const out: Record<string, ProviderConfig> = {};
  for (const a of ADAPTERS) {
    const d = defaultConfig(a.meta.id);
    const s = saved[a.meta.id] ?? {};
    out[a.meta.id] = { ...d, ...s, models: { ...d.models, ...(s.models ?? {}) }, extra: { ...d.extra, ...(s.extra ?? {}) } };
  }
  return out;
}

export async function updateProviderConfig(id: string, patch: Partial<ProviderConfig>) {
  const all = await getJsonSetting<Record<string, Partial<ProviderConfig>>>('providers', {});
  const cur = all[id] ?? {};
  all[id] = {
    ...cur,
    ...patch,
    models: { ...(cur.models ?? {}), ...(patch.models ?? {}) },
    extra: { ...(cur.extra ?? {}), ...(patch.extra ?? {}) },
  };
  await setJsonSetting('providers', all);
  return (await getProviderConfigs())[id];
}

export async function providerContext(id: string, signal?: AbortSignal) {
  const a = getAdapter(id);
  if (!a) throw new Error(`Unknown provider ${id}`);
  const config = (await getProviderConfigs())[id];
  const secret = a.meta.secret ? await getSecret(a.meta.secret) : '';
  return { adapter: a, ctx: { config, secret, signal } };
}

/** Whether the provider has what it needs to make a request. */
export function isConfigured(a: ProviderAdapter, config: ProviderConfig, secret: string) {
  if (a.meta.secret && !a.meta.secretOptional && !secret) return false;
  for (const f of a.meta.fields ?? []) if (f.required && !config.extra[f.key]) return false;
  if (a.meta.id === 'piper' && !config.extra.voicesDir) return false;
  return true;
}

export function supports(a: ProviderAdapter, cap: Capability) {
  return a.meta.capabilities.includes(cap);
}
