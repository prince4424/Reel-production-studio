import { prisma } from '../db.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { registerSecret } from '../lib/logger.js';

/** Secrets are per provider. Env vars win over values saved from the Settings screen. */
export const SECRET_ENV: Record<string, string> = {
  openai: 'OPENAI_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  cloudflare: 'CLOUDFLARE_API_TOKEN',
  pollinations: 'POLLINATIONS_API_KEY',
  huggingface: 'HF_TOKEN',
  gemini: 'GEMINI_API_KEY',
};
export type SecretName = keyof typeof SECRET_ENV;

for (const env of Object.values(SECRET_ENV)) registerSecret(process.env[env]);

function envSecret(name: string) {
  const env = SECRET_ENV[name];
  return env ? (process.env[env] ?? '') : '';
}

export async function getSecret(name: string): Promise<string> {
  const fromEnv = envSecret(name);
  if (fromEnv) return fromEnv;
  const row = await prisma.setting.findUnique({ where: { key: `secret.${name}` } });
  if (!row) return '';
  try {
    const v = row.encrypted ? decrypt(row.value) : row.value;
    registerSecret(v);
    return v;
  } catch {
    return ''; // APP_SECRET changed: the key must be entered again
  }
}

export async function setSecret(name: string, value: string) {
  if (!(name in SECRET_ENV)) throw new Error('Unknown secret');
  const key = `secret.${name}`;
  const trimmed = value.trim();
  if (!trimmed) {
    await prisma.setting.deleteMany({ where: { key } });
    return;
  }
  registerSecret(trimmed);
  const enc = encrypt(trimmed);
  await prisma.setting.upsert({ where: { key }, create: { key, value: enc, encrypted: true }, update: { value: enc, encrypted: true } });
}

export async function secretStatus(name: string) {
  const v = await getSecret(name);
  return { configured: !!v, source: v ? (envSecret(name) ? 'env' : 'settings') : null, hint: v ? `••••${v.slice(-4)}` : null };
}

export interface AppSettings {
  /** Paid providers are refused by the server while this is on. On by default. */
  freeOnly: boolean;
  /** Only local tools (rules, Piper, local SD, FFmpeg, uploads). No network AI calls at all. */
  offlineMode: boolean;
  /** Offline placeholder generators for trying the workflow (beep voice, drawn frames). */
  testMode: boolean;
  wordsPerSecond: number;
}

export const DEFAULTS: AppSettings = {
  freeOnly: true,
  offlineMode: false,
  testMode: false,
  wordsPerSecond: 2.6,
};

export async function getSettings(): Promise<AppSettings> {
  const rows = await prisma.setting.findMany({ where: { key: { startsWith: 'app.' } } });
  const s: any = { ...DEFAULTS };
  for (const r of rows) {
    const k = r.key.slice(4);
    if (!(k in DEFAULTS)) continue;
    try {
      s[k] = JSON.parse(r.value);
    } catch {
      /* ignore */
    }
  }
  return s;
}

export async function updateSettings(patch: Partial<AppSettings>) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS) || v === undefined) continue;
    const key = `app.${k}`;
    const value = JSON.stringify(v);
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  return getSettings();
}

export async function getJsonSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.setting.findUnique({ where: { key } });
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export async function setJsonSetting(key: string, value: unknown) {
  const v = JSON.stringify(value);
  await prisma.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}
