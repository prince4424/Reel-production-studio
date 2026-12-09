import { getSecret, getSettings } from './settings.js';
import { MissingKeyError, ProviderError } from '../lib/errors.js';
import { redact } from '../lib/logger.js';

const BASE = 'https://api.openai.com/v1';

async function key() {
  const k = await getSecret('openaiKey');
  if (!k) throw new MissingKeyError('OpenAI');
  return k;
}

async function call(path: string, body: unknown | undefined, signal?: AbortSignal, apiKey?: string) {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${apiKey ?? (await key())}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).catch((e) => {
    throw new ProviderError('OpenAI', 503, `network error (${redact(e.message)})`);
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? text.slice(0, 300) ?? res.statusText;
    throw new ProviderError('OpenAI', res.status, `${res.status} ${redact(msg)}`);
  }
  return json;
}

export async function testOpenAI(candidateKey?: string) {
  const json = await call('/models', undefined, undefined, candidateKey);
  const ids: string[] = (json?.data ?? []).map((m: any) => m.id);
  const s = await getSettings();
  return {
    ok: true,
    modelCount: ids.length,
    textModelAvailable: ids.includes(s.openaiTextModel),
    imageModelAvailable: ids.includes(s.openaiImageModel),
    imageModels: ids.filter((i) => /image|dall-e/.test(i)).sort(),
    textModels: ids.filter((i) => /^(gpt|o\d)/.test(i) && !/image|audio|realtime|tts|transcribe|search/.test(i)).sort(),
  };
}

/** Chat completion constrained to a JSON schema. */
export async function chatJson<T>(opts: {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<T> {
  const s = await getSettings();
  const json = await call(
    '/chat/completions',
    {
      model: s.openaiTextModel,
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: opts.schemaName, strict: true, schema: opts.schema } },
    },
    opts.signal,
  );
  const msg = json?.choices?.[0]?.message;
  if (msg?.refusal) throw new ProviderError('OpenAI', 422, `refused: ${msg.refusal}`);
  try {
    return JSON.parse(msg?.content ?? '') as T;
  } catch {
    throw new ProviderError('OpenAI', 502, 'returned an invalid JSON analysis');
  }
}

/** Generates one image and returns PNG/JPEG bytes. */
export async function generateImage(prompt: string, signal?: AbortSignal): Promise<{ data: Buffer; model: string; size: string }> {
  const s = await getSettings();
  const isDalle = s.openaiImageModel.startsWith('dall-e');
  const quality = isDalle ? (s.imageQuality === 'high' ? 'hd' : 'standard') : s.imageQuality;
  const body: Record<string, unknown> = { model: s.openaiImageModel, prompt, size: s.imageSize, n: 1, quality };
  if (isDalle) body.response_format = 'b64_json';
  const json = await call('/images/generations', body, signal);
  const item = json?.data?.[0];
  if (item?.b64_json) return { data: Buffer.from(item.b64_json, 'base64'), model: s.openaiImageModel, size: s.imageSize };
  if (item?.url) {
    const r = await fetch(item.url, { signal });
    return { data: Buffer.from(await r.arrayBuffer()), model: s.openaiImageModel, size: s.imageSize };
  }
  throw new ProviderError('OpenAI', 502, 'image response contained no image');
}
