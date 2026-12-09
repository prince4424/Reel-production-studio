import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { config } from '../../config.js';
import { runFfmpeg } from '../../lib/ffmpeg.js';
import { AppError } from '../../lib/errors.js';
import type { ProviderAdapter, WordTiming } from '../types.js';
import { hasDevanagari } from '../../lib/text.js';

const FREE = { usd: 0, units: 0, unitLabel: '' };

/** Rule-based script analysis (sentence splitting + keyword heuristics). Always available offline. */
export const rulesProvider: ProviderAdapter = {
  meta: {
    id: 'rules',
    name: 'Rule-based (offline)',
    capabilities: ['text'],
    pricing: 'free',
    local: true,
    website: '',
    docs: '',
    freeOffer: 'Runs on this server. No account, no limit.',
    commercialUse: 'Yes',
    quotaCheck: 'none',
    notes: 'Splits sentences into scenes and writes simple prompts. Less creative than an AI model, but never changes your words.',
  },
  getModels: async () => [{ id: 'rules-v1', name: 'Rules v1' }],
  checkAvailability: async () => ({ ok: true, detail: 'Built in' }),
  estimateCost: () => FREE,
};

/** Proportional timing estimate from character counts. Used when no word timestamps exist. */
export const estimateProvider: ProviderAdapter = {
  meta: {
    id: 'estimate',
    name: 'Timing estimate (offline)',
    capabilities: ['align'],
    pricing: 'free',
    local: true,
    website: '',
    docs: '',
    freeOffer: 'Runs on this server.',
    commercialUse: 'Yes',
    quotaCheck: 'none',
    notes: 'Spreads the narration over the audio length by text length, skipping detected silences. Check scene cuts by ear and adjust on the timeline.',
  },
  getModels: async () => [{ id: 'proportional', name: 'Proportional' }],
  checkAvailability: async () => ({ ok: true, detail: 'Built in' }),
  estimateCost: () => FREE,
};

/** Placeholder generators for trying the workflow without any AI service. */
export const testProvider: ProviderAdapter = {
  meta: {
    id: 'test',
    name: 'Test generators (offline)',
    capabilities: ['image', 'voice'],
    pricing: 'free',
    local: true,
    website: '',
    docs: '',
    freeOffer: 'Runs on this server.',
    commercialUse: 'Placeholders only',
    quotaCheck: 'none',
    notes: 'Draws labelled placeholder frames and makes a beep track with real word timing. For testing the pipeline, not for publishing.',
  },
  getModels: async () => [{ id: 'test', name: 'Placeholder' }],
  checkAvailability: async () => ({ ok: true, detail: 'Built in' }),
  estimateCost: () => FREE,
  getVoices: async () => [{ id: 'beep', name: 'Beep track (not a real voice)' }],
  async generateImage(req) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rps-img-'));
    try {
      const out = path.join(tmp, 'frame.png');
      const textFile = path.join(tmp, 'text.txt');
      // drawtext has no font fallback: draw Devanagari-only text with the Devanagari font, else Latin with Poppins.
      const quoted = /"([^"]+)"/.exec(req.prompt)?.[1] ?? req.prompt;
      const label = hasDevanagari(quoted) ? quoted.replace(/[A-Za-z]+/g, '').replace(/\s+/g, ' ').trim() : quoted;
      fs.writeFileSync(textFile, wrap(label, Math.max(14, Math.round(req.width / 36))).slice(0, 600));
      const hue = Math.abs(hash(req.prompt)) % 360;
      const font = fontFor(label);
      const latin = fontFor('');
      await runFfmpeg([
        '-f', 'lavfi', '-i', `gradients=s=${req.width}x${req.height}:c0=0x1c2033:c1=0x${hslHex(hue)}:x0=0:y0=0:x1=${req.width}:y1=${req.height}:d=1`,
        '-vf', `drawtext=fontfile='${font}':textfile='${textFile}':fontcolor=white@0.92:fontsize=${Math.round(req.width / 22)}:line_spacing=12:x=(w-tw)/2:y=(h-th)/2,drawtext=fontfile='${latin}':text='TEST FRAME':fontcolor=white@0.5:fontsize=${Math.round(req.width / 28)}:x=(w-tw)/2:y=h*0.08`,
        '-frames:v', '1', out,
      ]);
      return { data: fs.readFileSync(out), mime: 'image/png', model: 'test' };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
  async generateSpeech(req) {
    const speed = Number(req.settings?.nativeSpeed ?? 1) || 1;
    const { wav, words } = beepTrack(req.text, speed);
    return { audio: wav, format: 'wav', words, model: 'test' };
  },
};

/** Piper: free, open-source, runs locally (CPU). Hindi and English voices exist. */
export const piperProvider: ProviderAdapter = {
  meta: {
    id: 'piper',
    name: 'Piper TTS (local)',
    capabilities: ['voice'],
    pricing: 'free',
    local: true,
    website: 'https://github.com/OHF-Voice/piper1-gpl',
    docs: 'https://huggingface.co/rhasspy/piper-voices',
    freeOffer: 'Free and open source. Runs on this server, no account.',
    commercialUse: 'Check each voice model card: voices carry their own dataset licences.',
    quotaCheck: 'none',
    notes: 'Needs the piper program and at least one voice (.onnx + .onnx.json) downloaded. Hindi voices: hi_IN-pratham, hi_IN-priyamvada, hi_IN-rohan. Clear but less expressive than ElevenLabs. No word timestamps: timing comes from alignment.',
    fields: [
      { key: 'binary', label: 'Piper program path', placeholder: 'piper' },
      { key: 'voicesDir', label: 'Folder with .onnx voices', placeholder: '/data/piper-voices' },
    ],
  },
  async getModels(_cap, ctx) {
    return (await listPiperVoices(ctx.config.extra.voicesDir)).map((v) => ({ id: v.id, name: v.name }));
  },
  async checkAvailability(ctx) {
    await runCommand(ctx.config.extra.binary || 'piper', ['--help'], '');
    const voices = await listPiperVoices(ctx.config.extra.voicesDir);
    if (!voices.length) throw new AppError(422, `Piper runs, but no .onnx voices were found in "${ctx.config.extra.voicesDir || '(not set)'}".`);
    return { ok: true, detail: `${voices.length} voice(s)` };
  },
  estimateCost: () => FREE,
  getVoices: async (ctx) => listPiperVoices(ctx.config.extra.voicesDir),
  async generateSpeech(req, ctx) {
    const voices = await listPiperVoices(ctx.config.extra.voicesDir);
    const voice = voices.find((v) => v.id === req.voiceId) ?? voices[0];
    if (!voice) throw new AppError(422, 'No Piper voice found. Download a voice into the voices folder.');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rps-piper-'));
    try {
      const out = path.join(tmp, 'out.wav');
      const speed = Math.min(2, Math.max(0.5, Number(req.settings?.nativeSpeed ?? 1) || 1));
      await runCommand(
        ctx.config.extra.binary || 'piper',
        ['--model', path.join(ctx.config.extra.voicesDir, `${voice.id}.onnx`), '--output_file', out, '--length_scale', String(1 / speed)],
        req.text,
      );
      return { audio: fs.readFileSync(out), format: 'wav', model: voice.id };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
};

async function listPiperVoices(dir?: string) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.onnx') && fs.existsSync(path.join(dir, `${f}.json`)))
    .map((f) => {
      const id = f.replace(/\.onnx$/, '');
      let language: string | undefined;
      try {
        language = JSON.parse(fs.readFileSync(path.join(dir, `${f}.json`), 'utf8'))?.language?.code;
      } catch {
        /* ignore */
      }
      return { id, name: id, language };
    });
}

function runCommand(bin: string, args: string[], stdin: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    child.on('error', (e) => reject(new AppError(422, `Could not run ${bin}: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new AppError(500, `${bin} failed: ${err.slice(-400)}`))));
    child.stdin.end(stdin);
  });
}

// ---------- helpers ----------

export function fontFor(text: string) {
  return /[ऀ-ॿ]/.test(text)
    ? path.join(config.fontsDir, 'NotoSansDevanagari-Bold.ttf')
    : path.join(config.fontsDir, 'Poppins-Bold.ttf');
}

function wrap(text: string, width: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width) {
      if (cur) lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 9).join('\n');
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

function hslHex(h: number) {
  const s = 0.45, l = 0.32;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `${f(0)}${f(8)}${f(4)}`;
}

/** Beep per word, length ~ word length, pauses at punctuation. Returns WAV + exact word timings. */
export function beepTrack(text: string, speed = 1) {
  const rate = 22050;
  const tokens = text.split(/\s+/).filter(Boolean);
  const words: WordTiming[] = [];
  const segments: { start: number; dur: number; freq: number }[] = [];
  let t = 0.15;
  for (const tok of tokens) {
    const letters = tok.replace(/[^\p{L}\p{N}]/gu, '').length || 1;
    const dur = Math.max(0.16, letters * 0.055) / speed;
    segments.push({ start: t, dur, freq: 380 + (hash(tok) % 5) * 60 });
    words.push({ text: tok, start: t, end: t + dur });
    t += dur + 0.07 / speed;
    if (/[.!?।]$/.test(tok)) t += 0.32 / speed;
    else if (/[,;:]$/.test(tok)) t += 0.14 / speed;
  }
  const total = t + 0.25;
  const n = Math.ceil(total * rate);
  const pcm = Buffer.alloc(n * 2);
  for (const s of segments) {
    const a = Math.floor(s.start * rate);
    const b = Math.min(n, Math.floor((s.start + s.dur) * rate));
    for (let i = a; i < b; i++) {
      const env = Math.min(1, (i - a) / 300, (b - i) / 300);
      pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * s.freq * (i - a)) / rate) * 9000 * env), i * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return { wav: Buffer.concat([header, pcm]), words };
}
