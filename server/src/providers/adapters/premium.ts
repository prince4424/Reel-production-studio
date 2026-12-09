import fs from 'node:fs';
import path from 'node:path';
import { AppError, ProviderError } from '../../lib/errors.js';
import { http, httpJson, sniffImageMime } from '../http.js';
import type { Ctx, ProviderAdapter, WordTiming } from '../types.js';

// ---------------------------------------------------------------------------
// OpenAI (paid). Image API: gpt-image-2 and newer accept custom WxH sizes.
// ---------------------------------------------------------------------------

const OA = 'https://api.openai.com/v1';
const oaHeaders = (ctx: Ctx) => ({ Authorization: `Bearer ${ctx.secret}`, 'Content-Type': 'application/json' });
const IMAGE_PRICE: Record<string, number> = { low: 0.02, medium: 0.07, high: 0.25, auto: 0.25 };

export const openaiProvider: ProviderAdapter = {
  meta: {
    id: 'openai',
    name: 'OpenAI',
    capabilities: ['text', 'image'],
    pricing: 'paid',
    local: false,
    secret: 'openai',
    website: 'https://platform.openai.com/api-keys',
    docs: 'https://platform.openai.com/docs/guides/image-generation',
    freeOffer: 'No free API tier. Every request is billed to your OpenAI account.',
    commercialUse: 'Allowed under OpenAI terms.',
    quotaCheck: 'none',
    notes: 'Highest image quality and best script analysis, but always paid. Cost estimates are approximate; check platform.openai.com/usage.',
    fields: [{ key: 'imageQuality', label: 'Image quality (low / medium / high)', placeholder: 'high' }],
  },
  async getModels(cap, ctx) {
    const fallback = cap === 'image' ? ['gpt-image-2', 'gpt-image-1.5', 'gpt-image-1'] : ['gpt-5.6', 'gpt-5-mini'];
    if (!ctx.secret) return fallback.map((id) => ({ id, name: id }));
    const j = await httpJson('OpenAI', `${OA}/models`, { headers: oaHeaders(ctx), timeoutMs: 15_000 }).catch(() => null);
    const ids: string[] = (j?.data ?? []).map((m: any) => m.id);
    const filtered = cap === 'image' ? ids.filter((i) => /image|dall-e/.test(i)) : ids.filter((i) => /^(gpt|o\d)/.test(i) && !/image|audio|realtime|tts|transcribe|search/.test(i));
    return (filtered.length ? filtered.sort() : fallback).map((id) => ({ id, name: id }));
  },
  async checkAvailability(ctx) {
    if (!ctx.secret) throw new AppError(412, 'Add an OpenAI API key.');
    const j = await httpJson('OpenAI', `${OA}/models`, { headers: oaHeaders(ctx), timeoutMs: 15_000 });
    return { ok: true, detail: `${j?.data?.length ?? 0} models available` };
  },
  estimateCost(cap, input, ctx) {
    if (cap === 'image') {
      const per = IMAGE_PRICE[ctx.config.extra.imageQuality || 'high'] ?? 0.25;
      return { usd: per * (input.count ?? 1), units: input.count ?? 1, unitLabel: 'images', note: 'Approximate list price per portrait image' };
    }
    return { usd: 0.03, units: 1, unitLabel: 'analysis', note: 'Approximate, depends on script length and model' };
  },
  async generateImage(req, ctx) {
    const model = req.model || ctx.config.models.image || 'gpt-image-2';
    const quality = ctx.config.extra.imageQuality || 'high';
    const flexible = !/^(gpt-image-1|dall-e)/.test(model);
    const size = flexible ? `${Math.round(req.width / 16) * 16}x${Math.round(req.height / 16) * 16}` : req.height > req.width ? '1024x1536' : req.width > req.height ? '1536x1024' : '1024x1024';
    const body: Record<string, unknown> = { model, prompt: req.prompt, size, n: 1 };
    if (model.startsWith('dall-e')) Object.assign(body, { response_format: 'b64_json', quality: quality === 'high' ? 'hd' : 'standard' });
    else body.quality = quality;
    const j = await httpJson('OpenAI', `${OA}/images/generations`, { method: 'POST', headers: oaHeaders(ctx), body: JSON.stringify(body), signal: ctx.signal, timeoutMs: 300_000 });
    const item = j?.data?.[0];
    let data: Buffer;
    if (item?.b64_json) data = Buffer.from(item.b64_json, 'base64');
    else if (item?.url) data = Buffer.from(await (await http('OpenAI', item.url, { signal: ctx.signal })).arrayBuffer());
    else throw new ProviderError('OpenAI', 502, 'no image in response');
    return { data, mime: sniffImageMime(data), model };
  },
  async generateJson<T>(req: { system: string; user: string; schemaName: string; schema: Record<string, unknown>; model?: string }, ctx: Ctx): Promise<T> {
    const model = req.model || ctx.config.models.text || 'gpt-5.6';
    const j = await httpJson('OpenAI', `${OA}/chat/completions`, {
      method: 'POST',
      headers: oaHeaders(ctx),
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
      }),
      signal: ctx.signal,
      timeoutMs: 300_000,
    });
    const msg = j?.choices?.[0]?.message;
    if (msg?.refusal) throw new ProviderError('OpenAI', 422, `refused: ${msg.refusal}`);
    try {
      return JSON.parse(msg?.content ?? '') as T;
    } catch {
      throw new ProviderError('OpenAI', 502, 'returned invalid JSON');
    }
  },
};

// ---------------------------------------------------------------------------
// ElevenLabs. Free plan: monthly credits, non-commercial, stops at the limit.
// Paid plans can bill usage beyond included credits.
// ---------------------------------------------------------------------------

const EL = 'https://api.elevenlabs.io/v1';
const elHeaders = (ctx: Ctx) => ({ 'xi-api-key': ctx.secret });

export const elevenlabsProvider: ProviderAdapter = {
  meta: {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    capabilities: ['voice', 'align'],
    pricing: 'free_tier',
    local: false,
    secret: 'elevenlabs',
    website: 'https://elevenlabs.io/app/settings/api-keys',
    docs: 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps',
    freeOffer: 'Free plan: a small monthly character allowance. The quota shown here is read live from your account.',
    commercialUse: 'Free plan: not for commercial use and requires attribution. Paid plans: commercial use allowed.',
    quotaCheck: 'api',
    notes: 'Best voice quality and exact word timestamps. Mark the plan "free" only if your account is on the Free plan (it stops at the limit; paid plans can bill extra usage).',
  },
  async getModels(_cap, ctx) {
    if (!ctx.secret) return [{ id: 'eleven_multilingual_v2', name: 'Multilingual v2' }];
    const j = await httpJson('ElevenLabs', `${EL}/models`, { headers: elHeaders(ctx), timeoutMs: 15_000 }).catch(() => []);
    const list = (j as any[]).filter((m) => m.can_do_text_to_speech).map((m) => ({ id: m.model_id, name: m.name, details: { languages: (m.languages ?? []).map((l: any) => l.language_id) } }));
    return list.length ? list : [{ id: 'eleven_multilingual_v2', name: 'Multilingual v2' }];
  },
  async checkAvailability(ctx) {
    if (!ctx.secret) throw new AppError(412, 'Add an ElevenLabs API key.');
    const q = await elevenlabsProvider.getQuota!(ctx).catch(async () => {
      const v = await httpJson('ElevenLabs', `${EL}/voices`, { headers: elHeaders(ctx), timeoutMs: 15_000 });
      return { text: `${v?.voices?.length ?? 0} voices (key cannot read subscription)` } as any;
    });
    return { ok: true, detail: q.text };
  },
  async getQuota(ctx) {
    const u = await httpJson('ElevenLabs', `${EL}/user/subscription`, { headers: elHeaders(ctx), timeoutMs: 15_000 });
    return {
      verified: true,
      used: u?.character_count,
      limit: u?.character_limit,
      text: `${u?.tier ?? 'plan'}: ${Number(u?.character_count ?? 0).toLocaleString()} of ${Number(u?.character_limit ?? 0).toLocaleString()} credits used this period`,
      checkedAt: new Date().toISOString(),
    };
  },
  estimateCost(_cap, input) {
    const chars = input.chars ?? 1000;
    return { usd: (chars / 1000) * 0.3, units: chars, unitLabel: 'characters', freeUnits: chars, note: 'Uses plan credits first; $0.30/1k chars is a rough overage estimate for paid plans' };
  },
  async getVoices(ctx) {
    const j = await httpJson('ElevenLabs', `${EL}/voices`, { headers: elHeaders(ctx), timeoutMs: 20_000 });
    return (j?.voices ?? []).map((v: any) => ({ id: v.voice_id, name: v.name, previewUrl: v.preview_url ?? null, labels: v.labels ?? {}, language: v.labels?.language }));
  },
  async generateSpeech(req, ctx) {
    const s = req.settings ?? {};
    const body: Record<string, unknown> = {
      text: req.text,
      model_id: req.model || ctx.config.models.voice || 'eleven_multilingual_v2',
      voice_settings: {
        stability: s.stability ?? 0.5,
        similarity_boost: s.similarity ?? 0.75,
        style: s.style ?? 0,
        use_speaker_boost: s.speakerBoost ?? true,
        speed: Math.min(1.2, Math.max(0.7, s.nativeSpeed ?? 1)),
      },
    };
    if (req.previousText) body.previous_text = req.previousText;
    if (req.nextText) body.next_text = req.nextText;
    if (s.languageCode) body.language_code = s.languageCode;
    const j = await httpJson('ElevenLabs', `${EL}/text-to-speech/${encodeURIComponent(req.voiceId)}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { ...elHeaders(ctx), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctx.signal,
      timeoutMs: 300_000,
    });
    if (!j?.audio_base64) throw new ProviderError('ElevenLabs', 502, 'no audio returned');
    const al = j.alignment ?? j.normalized_alignment;
    return {
      audio: Buffer.from(j.audio_base64, 'base64'),
      format: 'mp3',
      words: al ? charsToWords(al.characters ?? [], al.character_start_times_seconds ?? [], al.character_end_times_seconds ?? []) : undefined,
      model: String(body.model_id),
    };
  },
  async alignWords(audioFile, transcript, _lang, ctx) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(audioFile)]), path.basename(audioFile));
    form.append('text', transcript);
    const j = await httpJson('ElevenLabs', `${EL}/forced-alignment`, { method: 'POST', headers: elHeaders(ctx), body: form, signal: ctx.signal, timeoutMs: 300_000 });
    return (j?.words ?? []).map((w: any) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) })).filter((w: WordTiming) => w.text.trim());
  },
};

/** Groups ElevenLabs character timings into words. */
export function charsToWords(chars: string[], starts: number[], ends: number[]): WordTiming[] {
  const words: WordTiming[] = [];
  let cur: WordTiming | null = null;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (/\s/.test(c)) {
      if (cur) words.push(cur);
      cur = null;
      continue;
    }
    if (!cur) cur = { text: c, start: starts[i] ?? 0, end: ends[i] ?? starts[i] ?? 0 };
    else {
      cur.text += c;
      cur.end = ends[i] ?? cur.end;
    }
  }
  if (cur) words.push(cur);
  return words;
}

// ---------------------------------------------------------------------------
// Google Veo via the Gemini API (paid tier only; free tier lists Veo as "not available").
// ---------------------------------------------------------------------------

const GEM = 'https://generativelanguage.googleapis.com/v1beta';
const VEO_PRICE: Record<string, number> = { lite: 0.05, fast: 0.15, standard: 0.4 };

export const veoProvider: ProviderAdapter = {
  meta: {
    id: 'veo',
    name: 'Google Veo (Gemini API)',
    capabilities: ['video'],
    pricing: 'paid',
    local: false,
    secret: 'gemini',
    website: 'https://aistudio.google.com/apikey',
    docs: 'https://ai.google.dev/gemini-api/docs/video',
    freeOffer: 'No free API tier: Veo needs Gemini API paid billing. (The Gemini app and Flow websites have their own limited free use; use the manual workflow for those.)',
    commercialUse: 'Allowed under Google generative AI terms.',
    quotaCheck: 'none',
    notes: 'Clips of 4, 6 or 8 seconds, 9:16 or 16:9. Price per second of video depends on the model tier; check ai.google.dev/pricing.',
  },
  async getModels(_cap, ctx) {
    const fallback = ['veo-3.1-lite-generate-preview', 'veo-3.1-fast-generate-preview', 'veo-3.1-generate-preview'];
    if (!ctx.secret) return fallback.map((id) => ({ id, name: id }));
    const j = await httpJson('Gemini', `${GEM}/models?pageSize=200`, { headers: { 'x-goog-api-key': ctx.secret }, timeoutMs: 15_000 }).catch(() => null);
    const ids: string[] = (j?.models ?? []).map((m: any) => String(m.name).replace(/^models\//, '')).filter((n: string) => n.startsWith('veo'));
    return (ids.length ? ids : fallback).map((id) => ({ id, name: id, details: { durations: [4, 6, 8] } }));
  },
  async checkAvailability(ctx) {
    if (!ctx.secret) throw new AppError(412, 'Add a Gemini API key.');
    await httpJson('Gemini', `${GEM}/models?pageSize=1`, { headers: { 'x-goog-api-key': ctx.secret }, timeoutMs: 15_000 });
    return { ok: true, detail: 'Key accepted (Veo also needs paid billing on the project)' };
  },
  estimateCost(_cap, input, ctx) {
    const model = input.model || ctx.config.models.video || 'veo-3.1-fast-generate-preview';
    const tier = model.includes('lite') ? 'lite' : model.includes('fast') ? 'fast' : 'standard';
    const seconds = input.seconds ?? 8;
    return { usd: VEO_PRICE[tier] * seconds * (input.count ?? 1), units: seconds, unitLabel: 'video seconds', note: `≈$${VEO_PRICE[tier]}/s (${tier}); verify on ai.google.dev/pricing` };
  },
  async generateVideo(req, ctx, onProgress) {
    const model = req.model || ctx.config.models.video || 'veo-3.1-fast-generate-preview';
    const duration = [4, 6, 8].reduce((best, d) => (Math.abs(d - req.durationSeconds) < Math.abs(best - req.durationSeconds) ? d : best), 8);
    const instance: Record<string, unknown> = { prompt: req.prompt };
    if (req.image) instance.image = { bytesBase64Encoded: req.image.data.toString('base64'), mimeType: req.image.mime };
    const start = await httpJson('Gemini', `${GEM}/models/${model}:predictLongRunning`, {
      method: 'POST',
      headers: { 'x-goog-api-key': ctx.secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [instance],
        parameters: { aspectRatio: req.aspect === '1:1' ? '9:16' : req.aspect, durationSeconds: duration, ...(req.negativePrompt ? { negativePrompt: req.negativePrompt } : {}) },
      }),
      signal: ctx.signal,
    });
    const opName = start?.name;
    if (!opName) throw new ProviderError('Gemini', 502, 'no operation returned');
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10_000));
      if (ctx.signal?.aborted) throw new AppError(499, 'Cancelled');
      const op = await httpJson('Gemini', `${GEM}/${opName}`, { headers: { 'x-goog-api-key': ctx.secret }, signal: ctx.signal });
      onProgress?.('Veo is rendering the clip');
      if (op?.error) throw new ProviderError('Gemini', 422, op.error.message ?? 'generation failed');
      if (op?.done) {
        const uri = op?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) throw new ProviderError('Gemini', 422, 'finished without a video (possibly filtered by safety rules)');
        const res = await http('Gemini', uri, { headers: { 'x-goog-api-key': ctx.secret }, signal: ctx.signal, timeoutMs: 300_000 });
        return { data: Buffer.from(await res.arrayBuffer()), mime: 'video/mp4', model, durationSeconds: duration };
      }
    }
    throw new ProviderError('Gemini', 504, 'timed out waiting for the video');
  },
};
