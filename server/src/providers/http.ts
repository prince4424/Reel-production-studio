import { ProviderError } from '../lib/errors.js';
import { redact } from '../lib/logger.js';
import { QuotaExceededError } from './types.js';

export interface HttpOptions extends RequestInit {
  timeoutMs?: number;
}

/** fetch with timeout, readable provider errors, and quota errors mapped to QuotaExceededError. */
export async function http(provider: string, url: string, opts: HttpOptions = {}): Promise<Response> {
  const { timeoutMs = 120_000, signal, ...init } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e: any) {
    if (signal?.aborted) throw e;
    const reason = ctrl.signal.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : `network error (${redact(e?.cause?.code ?? e?.message ?? e)})`;
    throw new ProviderError(provider, 503, reason);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  const msg = extractMessage(text) || res.statusText;
  if (res.status === 429 || res.status === 402) {
    throw new QuotaExceededError(`${provider}: ${res.status} ${redact(msg)} (free quota or rate limit reached)`);
  }
  throw new ProviderError(provider, res.status, `${res.status} ${redact(msg)}`);
}

export async function httpJson<T = any>(provider: string, url: string, opts: HttpOptions = {}): Promise<T> {
  const res = await http(provider, url, opts);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(provider, 502, `unexpected response: ${redact(text.slice(0, 200))}`);
  }
}

function extractMessage(text: string): string {
  try {
    const j = JSON.parse(text);
    const d = j?.detail;
    return (
      j?.error?.message ??
      (typeof j?.error === 'string' ? j.error : undefined) ??
      j?.errors?.[0]?.message ??
      (typeof d === 'string' ? d : d?.message) ??
      j?.message ??
      text.slice(0, 300)
    );
  } catch {
    return text.slice(0, 300);
  }
}

export function sniffImageMime(buf: Buffer): string {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}
