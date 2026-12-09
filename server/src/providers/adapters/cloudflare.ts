import fs from 'node:fs';
import { AppError, ProviderError } from '../../lib/errors.js';
import { http, httpJson, sniffImageMime } from '../http.js';
import type { Ctx, ProviderAdapter, WordTiming } from '../types.js';
import { localNeuronsToday } from '../usage.js';

/**
 * Cloudflare Workers AI (verified against developers.cloudflare.com, Dec 2026):
 * 10,000 neurons/day free on every account, reset 00:00 UTC. On the Workers Free plan
 * requests fail above the allowance; on Workers Paid the overage is billed at $0.011/1k neurons.
 */
const NEURON_USD = 0.011 / 1000;
const FREE_NEURONS = 10_000;

const MODELS = {
  text: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  image: '@cf/black-forest-labs/flux-1-schnell',
  align: '@cf/openai/whisper-large-v3-turbo',
};

function base(ctx: Ctx) {
  const acct = ctx.config.extra.accountId?.trim();
  if (!acct) throw new AppError(412, 'Cloudflare account ID is missing. Add it in AI Providers.');
  if (!ctx.secret) throw new AppError(412, 'Cloudflare API token is missing. Add it in AI Providers.');
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/run/`;
}

const auth = (ctx: Ctx) => ({ Authorization: `Bearer ${ctx.secret}` });

function imageNeurons(model: string, w: number, h: number, steps = 4) {
  const tiles = Math.ceil(w / 512) * Math.ceil(h / 512);
  if (model.includes('flux-1-schnell')) return tiles * 4.8 + steps * 9.6;
  return tiles * 30 + steps * 20; // conservative guess for other image models
}

export const cloudflareProvider: ProviderAdapter = {
  meta: {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    capabilities: ['text', 'image', 'align'],
    pricing: 'free_tier',
    local: false,
    secret: 'cloudflare',
    website: 'https://dash.cloudflare.com/',
    docs: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
    freeOffer: '10,000 neurons per day on every account (about 170 FLUX.1 schnell images, or many script analyses). Resets 00:00 UTC.',
    commercialUse: 'Allowed by Cloudflare; each model also has its own licence (FLUX.1 schnell: see bfl.ai terms).',
    quotaCheck: 'local_estimate',
    notes: 'Mark your plan as "free" only if the account is on Workers Free: then extra requests fail instead of being billed. FLUX.1 schnell makes square 1024×1024 images; frames are cropped to 9:16 when rendering.',
    fields: [{ key: 'accountId', label: 'Account ID', placeholder: 'Dashboard → Workers AI → REST API', required: true }],
  },
  async getModels(cap) {
    if (cap === 'text') return [{ id: MODELS.text, name: 'Llama 3.3 70B (JSON mode)' }, { id: '@cf/meta/llama-3.1-8b-instruct', name: 'Llama 3.1 8B (cheaper)' }];
    if (cap === 'image') return [{ id: MODELS.image, name: 'FLUX.1 schnell', details: { size: '1024x1024' } }];
    if (cap === 'align') return [{ id: MODELS.align, name: 'Whisper large v3 turbo' }];
    return [];
  },
  async checkAvailability(ctx) {
    const acct = ctx.config.extra.accountId?.trim();
    if (!acct || !ctx.secret) throw new AppError(412, 'Add both the account ID and an API token with Workers AI permission.');
    const j = await httpJson('Cloudflare', `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/models/search?per_page=1`, {
      headers: auth(ctx),
      timeoutMs: 20_000,
    });
    if (!j?.success) throw new ProviderError('Cloudflare', 401, j?.errors?.[0]?.message ?? 'token rejected');
    return { ok: true, detail: 'Token and account accepted' };
  },
  async getQuota() {
    const used = await localNeuronsToday('cloudflare');
    return {
      verified: false,
      used: Math.round(used),
      limit: FREE_NEURONS,
      text: `About ${Math.round(used).toLocaleString()} of 10,000 free neurons used today by this app (estimate; other use on your account is not counted).`,
      checkedAt: new Date().toISOString(),
    };
  },
  estimateCost(cap, input) {
    let neurons = 0;
    if (cap === 'image') neurons = imageNeurons(input.model ?? MODELS.image, 1024, 1024) * (input.count ?? 1);
    if (cap === 'text') neurons = ((input.chars ?? 4000) / 4) * 0.026668 + 1500 * 0.204805; // input + ~1.5k output tokens
    if (cap === 'align') neurons = ((input.seconds ?? 60) / 60) * 46.6;
    return { usd: neurons * NEURON_USD, units: Math.ceil(neurons), unitLabel: 'neurons', freeUnits: Math.ceil(neurons), note: 'Free within 10,000 neurons/day' };
  },
  async generateImage(req, ctx) {
    const model = req.model || ctx.config.models.image || MODELS.image;
    const body: Record<string, unknown> = { prompt: req.prompt.slice(0, 2048), steps: 4 };
    if (req.seed !== undefined) body.seed = req.seed;
    if (!model.includes('flux-1-schnell')) Object.assign(body, { width: req.width, height: req.height, negative_prompt: req.negativePrompt });
    const res = await http('Cloudflare', base(ctx) + model, {
      method: 'POST',
      headers: { ...auth(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctx.signal,
    });
    const type = res.headers.get('content-type') ?? '';
    let data: Buffer;
    if (type.startsWith('image/')) data = Buffer.from(await res.arrayBuffer());
    else {
      const j: any = await res.json();
      const b64 = j?.result?.image;
      if (!b64) throw new ProviderError('Cloudflare', 502, 'no image in response');
      data = Buffer.from(b64, 'base64');
    }
    return { data, mime: sniffImageMime(data), model, units: imageNeurons(model, 1024, 1024) };
  },
  async generateJson<T>(req: { system: string; user: string; schema: Record<string, unknown>; model?: string }, ctx: Ctx): Promise<T> {
    const model = req.model || ctx.config.models.text || MODELS.text;
    const j = await httpJson('Cloudflare', base(ctx) + model, {
      method: 'POST',
      headers: { ...auth(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        response_format: { type: 'json_schema', json_schema: req.schema },
        max_tokens: 6000,
      }),
      signal: ctx.signal,
      timeoutMs: 180_000,
    });
    const r = j?.result?.response;
    if (r && typeof r === 'object') return r as T;
    try {
      return JSON.parse(String(r)) as T;
    } catch {
      throw new ProviderError('Cloudflare', 502, 'model did not return valid JSON. Try again or use another analysis provider.');
    }
  },
  async alignWords(audioFile, _transcript, language, ctx) {
    const model = ctx.config.models.align || MODELS.align;
    const audio = fs.readFileSync(audioFile).toString('base64');
    const j = await httpJson('Cloudflare', base(ctx) + model, {
      method: 'POST',
      headers: { ...auth(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio, ...(language ? { language } : {}) }),
      signal: ctx.signal,
      timeoutMs: 300_000,
    });
    const words: WordTiming[] = [];
    for (const seg of j?.result?.segments ?? []) {
      if (Array.isArray(seg.words) && seg.words.length) {
        for (const w of seg.words) words.push({ text: String(w.word ?? w.text ?? '').trim(), start: Number(w.start), end: Number(w.end) });
      } else if (seg.text) {
        // Segment-level only: spread words across the segment.
        const toks = String(seg.text).trim().split(/\s+/);
        const dur = (Number(seg.end) - Number(seg.start)) / Math.max(1, toks.length);
        toks.forEach((t: string, i: number) => words.push({ text: t, start: Number(seg.start) + i * dur, end: Number(seg.start) + (i + 1) * dur }));
      }
    }
    if (!words.length) throw new ProviderError('Cloudflare', 502, 'transcription returned no timings');
    return words.filter((w) => w.text && Number.isFinite(w.start));
  },
};
