import fs from 'node:fs';
import path from 'node:path';
import { getSecret, getSettings } from './settings.js';
import { MissingKeyError, ProviderError } from '../lib/errors.js';
import { redact } from '../lib/logger.js';

const BASE = 'https://api.elevenlabs.io/v1';

export interface VoiceSettings {
  voiceId: string;
  voiceName?: string;
  modelId?: string;
  stability: number;
  similarity: number;
  style: number;
  speakerBoost: boolean;
  /** Native ElevenLabs speed (0.7–1.2). Extra speed change is done later with FFmpeg. */
  nativeSpeed?: number;
  languageCode?: string;
}

export const DEFAULT_VOICE: VoiceSettings = {
  voiceId: '',
  stability: 0.5,
  similarity: 0.75,
  style: 0,
  speakerBoost: true,
  nativeSpeed: 1,
};

/** Character-level alignment, as returned by ElevenLabs. */
export interface CharAlignment {
  characters: string[];
  starts: number[];
  ends: number[];
}

async function key() {
  const k = await getSecret('elevenKey');
  if (!k) throw new MissingKeyError('ElevenLabs');
  return k;
}

function errMessage(json: any, text: string) {
  const d = json?.detail;
  if (typeof d === 'string') return d;
  if (d?.message) return d.message;
  if (Array.isArray(d)) return d.map((x: any) => x.msg ?? JSON.stringify(x)).join('; ');
  return text.slice(0, 300);
}

async function request(p: string, init: RequestInit & { apiKey?: string } = {}) {
  const { apiKey, ...rest } = init;
  const res = await fetch(`${BASE}${p}`, {
    ...rest,
    headers: { 'xi-api-key': apiKey ?? (await key()), ...(rest.headers ?? {}) },
  }).catch((e) => {
    throw new ProviderError('ElevenLabs', 503, `network error (${redact(e.message)})`);
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  if (!res.ok) throw new ProviderError('ElevenLabs', res.status, `${res.status} ${redact(errMessage(json, text))}`);
  return json;
}

export async function testElevenLabs(candidateKey?: string) {
  try {
    const u = await request('/user', { apiKey: candidateKey });
    return {
      ok: true,
      tier: u?.subscription?.tier ?? null,
      characterCount: u?.subscription?.character_count ?? null,
      characterLimit: u?.subscription?.character_limit ?? null,
    };
  } catch (e) {
    // Restricted keys may lack user_read; fall back to listing voices.
    const v = await request('/voices', { apiKey: candidateKey });
    return { ok: true, tier: null, voices: v?.voices?.length ?? 0, note: (e as Error).message };
  }
}

export async function listVoices() {
  const json = await request('/voices');
  return (json?.voices ?? []).map((v: any) => ({
    id: v.voice_id,
    name: v.name,
    category: v.category,
    labels: v.labels ?? {},
    previewUrl: v.preview_url ?? null,
  }));
}

export async function listModels() {
  const json = await request('/models');
  return (json ?? [])
    .filter((m: any) => m.can_do_text_to_speech)
    .map((m: any) => ({ id: m.model_id, name: m.name, languages: (m.languages ?? []).map((l: any) => l.language_id) }));
}

/**
 * Text-to-speech with character timestamps. Long texts are split into chunks
 * (with previous/next text for natural prosody) and stitched together.
 */
export async function ttsWithTimestamps(
  chunks: string[],
  voice: VoiceSettings,
  signal?: AbortSignal,
): Promise<{ parts: { audio: Buffer; alignment: CharAlignment }[] }> {
  if (!voice.voiceId) throw new ProviderError('ElevenLabs', 400, 'Choose a voice first');
  const s = await getSettings();
  const parts: { audio: Buffer; alignment: CharAlignment }[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const body: Record<string, unknown> = {
      text: chunks[i],
      model_id: voice.modelId || s.elevenModel,
      voice_settings: {
        stability: voice.stability,
        similarity_boost: voice.similarity,
        style: voice.style,
        use_speaker_boost: voice.speakerBoost,
        speed: clamp(voice.nativeSpeed ?? 1, 0.7, 1.2),
      },
    };
    if (chunks.length > 1) {
      if (i > 0) body.previous_text = chunks[i - 1];
      if (i < chunks.length - 1) body.next_text = chunks[i + 1];
    }
    if (voice.languageCode) body.language_code = voice.languageCode;
    const json = await request(
      `/text-to-speech/${encodeURIComponent(voice.voiceId)}/with-timestamps?output_format=mp3_44100_128`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal },
    );
    const al = json?.alignment ?? json?.normalized_alignment;
    if (!json?.audio_base64) throw new ProviderError('ElevenLabs', 502, 'no audio returned');
    parts.push({
      audio: Buffer.from(json.audio_base64, 'base64'),
      alignment: {
        characters: al?.characters ?? [],
        starts: al?.character_start_times_seconds ?? [],
        ends: al?.character_end_times_seconds ?? [],
      },
    });
  }
  return { parts };
}

/** Forced alignment of existing audio (e.g. an uploaded voiceover) against its transcript. */
export async function forcedAlignment(audioFile: string, transcript: string, signal?: AbortSignal) {
  const form = new FormData();
  const data = fs.readFileSync(audioFile);
  form.append('file', new Blob([data]), path.basename(audioFile));
  form.append('text', transcript);
  const json = await request('/forced-alignment', { method: 'POST', body: form, signal });
  return {
    words: (json?.words ?? []).map((w: any) => ({ text: String(w.text), start: Number(w.start), end: Number(w.end) })),
  };
}

function clamp(v: number, a: number, b: number) {
  return Math.min(b, Math.max(a, v));
}
