import { prisma } from '../db.js';
import { config } from '../config.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { registerSecret } from '../lib/logger.js';

export type SecretName = 'openaiKey' | 'elevenKey';

export interface AppSettings {
  openaiTextModel: string;
  openaiImageModel: string;
  imageSize: string;
  imageQuality: string;
  elevenModel: string;
  /** When true, providers are replaced by offline test generators (no API calls, no cost). */
  testMode: boolean;
  wordsPerSecond: number;
}

export const DEFAULTS: AppSettings = {
  openaiTextModel: config.env.openaiTextModel || 'gpt-5.6',
  openaiImageModel: config.env.openaiImageModel || 'gpt-image-2',
  imageSize: '1024x1536',
  imageQuality: 'high',
  elevenModel: config.env.elevenModel || 'eleven_multilingual_v2',
  testMode: false,
  wordsPerSecond: 2.6,
};

const ENV_SECRETS: Record<SecretName, string> = {
  openaiKey: config.env.openaiKey,
  elevenKey: config.env.elevenKey,
};
Object.values(ENV_SECRETS).forEach(registerSecret);

export async function getSecret(name: SecretName): Promise<string> {
  if (ENV_SECRETS[name]) return ENV_SECRETS[name];
  const row = await prisma.setting.findUnique({ where: { key: name } });
  if (!row) return '';
  try {
    const v = row.encrypted ? decrypt(row.value) : row.value;
    registerSecret(v);
    return v;
  } catch {
    return ''; // APP_SECRET changed: key must be re-entered
  }
}

export async function setSecret(name: SecretName, value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    await prisma.setting.deleteMany({ where: { key: name } });
    return;
  }
  registerSecret(trimmed);
  const enc = encrypt(trimmed);
  await prisma.setting.upsert({
    where: { key: name },
    create: { key: name, value: enc, encrypted: true },
    update: { value: enc, encrypted: true },
  });
}

export async function secretStatus(name: SecretName) {
  const source = ENV_SECRETS[name] ? 'env' : 'settings';
  const v = await getSecret(name);
  return {
    configured: !!v,
    source: v ? source : null,
    hint: v ? `••••${v.slice(-4)}` : null,
  };
}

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
