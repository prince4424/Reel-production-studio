/**
 * Minimal logger that scrubs anything that looks like an API key before printing.
 * Known secrets registered with `registerSecret` are always replaced.
 */
const secrets = new Set<string>();

export function registerSecret(value: string | undefined | null) {
  if (value && value.length >= 8) secrets.add(value);
}

const KEY_PATTERNS = [
  /sk-[A-Za-z0-9_\-]{10,}/g, // OpenAI-style keys
  /\b[a-f0-9]{32,}\b/gi, // ElevenLabs-style hex keys
  /(xi-api-key|authorization)["']?\s*[:=]\s*["']?[^\s"',}]+/gi,
];

export function redact(input: unknown): string {
  let text = typeof input === 'string' ? input : input instanceof Error ? `${input.message}` : safeStringify(input);
  for (const s of secrets) text = text.split(s).join('[REDACTED]');
  for (const re of KEY_PATTERNS) text = text.replace(re, '[REDACTED]');
  return text;
}

function safeStringify(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function line(level: string, args: unknown[]) {
  return `${new Date().toISOString()} ${level} ${args.map(redact).join(' ')}`;
}

export const log = {
  info: (...a: unknown[]) => console.log(line('INFO ', a)),
  warn: (...a: unknown[]) => console.warn(line('WARN ', a)),
  error: (...a: unknown[]) => console.error(line('ERROR', a)),
};
