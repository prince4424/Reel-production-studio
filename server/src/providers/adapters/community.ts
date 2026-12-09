import { AppError, ProviderError } from '../../lib/errors.js';
import { http, httpJson, sniffImageMime } from '../http.js';
import type { Ctx, ProviderAdapter } from '../types.js';

// ---------------------------------------------------------------------------
// Pollinations (verified Dec 2026 against github.com/pollinations/pollinations APIDOCS):
// - Classic endpoint image.pollinations.ai/prompt/{prompt}: anonymous, free, one request
//   at a time and at least ~45 s apart; over the limit it answers 402 (pay-per-request
//   via a crypto wallet, which this app never does). May carry a logo.
// - gen.pollinations.ai with a key spends "pollen": free pollen from quests or paid top-ups.
// ---------------------------------------------------------------------------

let lastAnon = 0;
let anonChain: Promise<unknown> = Promise.resolve();
const ANON_GAP_MS = 46_000;

export const pollinationsProvider: ProviderAdapter = {
  meta: {
    id: 'pollinations',
    name: 'Pollinations',
    capabilities: ['image'],
    pricing: 'free_tier',
    local: false,
    secret: 'pollinations',
    secretOptional: true,
    website: 'https://enter.pollinations.ai',
    docs: 'https://github.com/pollinations/pollinations/blob/master/APIDOCS.md',
    freeOffer: 'Without a key: free and anonymous, one image at a time, about 45 s apart, may include a logo. With a key: uses your pollen balance (free pollen from quests, or paid top-ups).',
    commercialUse: 'Not clearly stated for the anonymous tier; check pollinations.ai terms before commercial use.',
    quotaCheck: 'api',
    notes: 'Without a key this provider is free and slow (about 45 s between images). With a key it is treated as paid unless you mark your plan "free" (you have never bought pollen).',
  },
  async getModels(_cap, ctx) {
    if (!ctx.secret) return [{ id: 'classic', name: 'Classic (anonymous)' }];
    try {
      const list = await httpJson('Pollinations', 'https://gen.pollinations.ai/image/models', { headers: { Authorization: `Bearer ${ctx.secret}` }, timeoutMs: 15_000 });
      const arr = Array.isArray(list) ? list : (list?.data ?? []);
      const models = arr.map((m: any) => (typeof m === 'string' ? m : m?.name ?? m?.id)).filter(Boolean);
      if (models.length) return models.map((m: string) => ({ id: m, name: m }));
    } catch {
      /* fall through */
    }
    return [{ id: 'flux', name: 'flux' }];
  },
  async checkAvailability(ctx) {
    if (!ctx.secret) {
      const res = await http('Pollinations', 'https://image.pollinations.ai/', { timeoutMs: 15_000 }).catch((e) => {
        throw e;
      });
      void res;
      return { ok: true, detail: 'Anonymous tier reachable (slow: ~45 s between images)' };
    }
    const b = await httpJson('Pollinations', 'https://gen.pollinations.ai/account/balance', { headers: { Authorization: `Bearer ${ctx.secret}` }, timeoutMs: 15_000 });
    return { ok: true, detail: `Key accepted. Balance: ${JSON.stringify(b).slice(0, 80)}` };
  },
  async getQuota(ctx) {
    const checkedAt = new Date().toISOString();
    if (!ctx.secret) return { verified: false, text: 'Anonymous tier: rate limited (about one image per 45 s). Quota not verified.', checkedAt };
    const b = await httpJson('Pollinations', 'https://gen.pollinations.ai/account/balance', { headers: { Authorization: `Bearer ${ctx.secret}` }, timeoutMs: 15_000 });
    const val = b?.balance ?? b?.pollen ?? b;
    return { verified: true, text: `Pollen balance: ${typeof val === 'object' ? JSON.stringify(val) : val}`, checkedAt };
  },
  estimateCost(_cap, input, ctx) {
    if (!ctx.secret) return { usd: 0, units: input.count ?? 1, unitLabel: 'images', note: 'Anonymous free tier' };
    return { usd: 0.01 * (input.count ?? 1), units: input.count ?? 1, unitLabel: 'images', note: 'Estimate: actual pollen cost depends on model' };
  },
  async generateImage(req, ctx) {
    const q = new URLSearchParams({ width: String(req.width), height: String(req.height), seed: String(req.seed ?? Math.floor(Math.random() * 1e9)) });
    if (ctx.secret) {
      const model = req.model || ctx.config.models.image || 'flux';
      q.set('model', model);
      q.set('nologo', 'true');
      const res = await http('Pollinations', `https://gen.pollinations.ai/image/${encodeURIComponent(req.prompt.slice(0, 1800))}?${q}`, {
        headers: { Authorization: `Bearer ${ctx.secret}` },
        signal: ctx.signal,
        timeoutMs: 180_000,
      });
      const data = Buffer.from(await res.arrayBuffer());
      return { data, mime: sniffImageMime(data), model };
    }
    // Anonymous: serialize and keep the documented gap between requests.
    const run = anonChain.then(async () => {
      const wait = lastAnon + ANON_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastAnon = Date.now();
      const res = await http('Pollinations', `https://image.pollinations.ai/prompt/${encodeURIComponent(req.prompt.slice(0, 1500))}?${q}`, {
        signal: ctx.signal,
        timeoutMs: 180_000,
      });
      const data = Buffer.from(await res.arrayBuffer());
      if (!sniffImageMime(data).startsWith('image/')) throw new ProviderError('Pollinations', 502, 'response was not an image');
      return { data, mime: sniffImageMime(data), model: 'classic' };
    });
    anonChain = run.catch(() => undefined);
    return run;
  },
};

// ---------------------------------------------------------------------------
// Hugging Face Inference Providers (verified Dec 2026, huggingface.co/docs/inference-providers/pricing):
// free accounts get a small monthly credit (listed as $0.10, "subject to change") and
// cannot go pay-as-you-go; PRO/Team accounts are billed past their credits.
// ---------------------------------------------------------------------------

export const huggingfaceProvider: ProviderAdapter = {
  meta: {
    id: 'huggingface',
    name: 'Hugging Face Inference',
    capabilities: ['image'],
    pricing: 'free_tier',
    local: false,
    secret: 'huggingface',
    website: 'https://huggingface.co/settings/tokens',
    docs: 'https://huggingface.co/docs/inference-providers/pricing',
    freeOffer: 'Free accounts: small monthly credits (Hugging Face lists $0.10, subject to change). That is only a handful of images a month.',
    commercialUse: 'Depends on each model licence (FLUX.1 schnell: Apache 2.0).',
    quotaCheck: 'none',
    notes: 'Mark the plan "free" only for a free (non-PRO) account: free accounts stop when credits run out; PRO accounts are billed.',
  },
  getModels: async () => [
    { id: 'black-forest-labs/FLUX.1-schnell', name: 'FLUX.1 schnell' },
    { id: 'stabilityai/stable-diffusion-xl-base-1.0', name: 'SDXL base 1.0' },
  ],
  async checkAvailability(ctx) {
    if (!ctx.secret) throw new AppError(412, 'Add a Hugging Face token with Inference permission.');
    const j = await httpJson('Hugging Face', 'https://huggingface.co/api/whoami-v2', { headers: { Authorization: `Bearer ${ctx.secret}` }, timeoutMs: 15_000 });
    return { ok: true, detail: `Signed in as ${j?.name ?? 'unknown'}` };
  },
  estimateCost: (_cap, input) => ({ usd: 0.005 * (input.count ?? 1), units: input.count ?? 1, unitLabel: 'images', note: 'Rough estimate; billed by compute time' }),
  async generateImage(req, ctx) {
    const model = req.model || ctx.config.models.image || 'black-forest-labs/FLUX.1-schnell';
    const res = await http('Hugging Face', `https://router.huggingface.co/hf-inference/models/${model}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.secret}`, 'Content-Type': 'application/json', Accept: 'image/png' },
      body: JSON.stringify({ inputs: req.prompt, parameters: { width: req.width, height: req.height, negative_prompt: req.negativePrompt || undefined } }),
      signal: ctx.signal,
      timeoutMs: 180_000,
    });
    const data = Buffer.from(await res.arrayBuffer());
    if (!sniffImageMime(data).startsWith('image/')) throw new ProviderError('Hugging Face', 502, 'response was not an image');
    return { data, mime: sniffImageMime(data), model };
  },
};

// ---------------------------------------------------------------------------
// Local Stable Diffusion: AUTOMATIC1111 / Forge web UI started with --api.
// ---------------------------------------------------------------------------

export const localSdProvider: ProviderAdapter = {
  meta: {
    id: 'localsd',
    name: 'Stable Diffusion (your own PC)',
    capabilities: ['image'],
    pricing: 'free',
    local: true,
    website: 'https://github.com/lllyasviel/stable-diffusion-webui-forge',
    docs: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API',
    freeOffer: 'Free and unlimited on your own hardware.',
    commercialUse: 'Depends on the checkpoint you load (SDXL base: CreativeML Open RAIL++-M).',
    quotaCheck: 'none',
    notes: 'Needs a PC with an NVIDIA GPU (about 8 GB VRAM for SDXL) running AUTOMATIC1111 or Forge with --api, reachable from this server.',
    fields: [{ key: 'baseUrl', label: 'Web UI address', placeholder: 'http://127.0.0.1:7860', required: true }],
  },
  async getModels(_cap, ctx) {
    const url = ctx.config.extra.baseUrl;
    if (!url) return [];
    const list = await httpJson('Stable Diffusion', `${url.replace(/\/$/, '')}/sdapi/v1/sd-models`, { timeoutMs: 10_000 }).catch(() => []);
    return (list as any[]).map((m) => ({ id: m.title, name: m.model_name ?? m.title }));
  },
  async checkAvailability(ctx) {
    const url = ctx.config.extra.baseUrl;
    if (!url) throw new AppError(412, 'Set the web UI address.');
    const list = await httpJson('Stable Diffusion', `${url.replace(/\/$/, '')}/sdapi/v1/sd-models`, { timeoutMs: 10_000 });
    return { ok: true, detail: `${(list as any[]).length} checkpoint(s)` };
  },
  estimateCost: () => ({ usd: 0, units: 0, unitLabel: '' }),
  async generateImage(req, ctx) {
    const url = (ctx.config.extra.baseUrl ?? '').replace(/\/$/, '');
    const body: Record<string, unknown> = {
      prompt: req.prompt,
      negative_prompt: req.negativePrompt ?? '',
      width: Math.round(req.width / 8) * 8,
      height: Math.round(req.height / 8) * 8,
      steps: 28,
      seed: req.seed ?? -1,
    };
    const model = req.model || ctx.config.models.image;
    if (model) body.override_settings = { sd_model_checkpoint: model };
    const j = await httpJson('Stable Diffusion', `${url}/sdapi/v1/txt2img`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctx.signal,
      timeoutMs: 600_000,
    });
    const b64 = j?.images?.[0];
    if (!b64) throw new ProviderError('Stable Diffusion', 502, 'no image returned');
    const data = Buffer.from(b64, 'base64');
    return { data, mime: sniffImageMime(data), model: model || 'current checkpoint' };
  },
};

export type { Ctx };
