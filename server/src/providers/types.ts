/**
 * Provider adapters. The rest of the app only talks to these interfaces, so a
 * provider whose API changes can be replaced by editing one adapter file.
 */

export type Capability = 'text' | 'image' | 'video' | 'voice' | 'align';

/**
 * free         – no account charges possible (local tools, anonymous free endpoints)
 * free_tier    – free allowance on an account that hard-stops at its limit when the
 *                user marks the account plan as "free"; otherwise treated as paid
 * paid         – always billed
 */
export type Pricing = 'free' | 'free_tier' | 'paid';

export interface ModelInfo {
  id: string;
  name: string;
  notes?: string;
  /** e.g. supported sizes, durations, languages */
  details?: Record<string, unknown>;
}

export interface ProviderMeta {
  id: string;
  name: string;
  capabilities: Capability[];
  pricing: Pricing;
  /** Runs on this server/computer (works in Offline mode) */
  local: boolean;
  /** Secret name used (see settings SECRET_ENV), if any */
  secret?: string;
  /** Secret is optional (e.g. Pollinations anonymous tier) */
  secretOptional?: boolean;
  website: string;
  docs: string;
  /** What the free offer actually is, verified against official docs (date noted). */
  freeOffer: string;
  commercialUse: string;
  quotaCheck: 'api' | 'local_estimate' | 'none';
  notes?: string;
  /** Extra non-secret settings this provider needs (account id, binary path, base URL...) */
  fields?: { key: string; label: string; placeholder?: string; required?: boolean }[];
}

export interface ProviderConfig {
  enabled: boolean;
  /** User-declared plan. Only "free" lets free_tier providers run in Free-only mode. */
  accountPlan: 'free' | 'paid' | 'unknown';
  /** Default model per capability */
  models: Partial<Record<Capability, string>>;
  /** Lower runs first among eligible providers */
  priority: number;
  extra: Record<string, string>;
}

export interface CostEstimate {
  usd: number;
  units: number;
  unitLabel: string;
  /** Estimated usage of a free allowance, e.g. Cloudflare neurons */
  freeUnits?: number;
  note?: string;
}

export interface QuotaStatus {
  verified: boolean;
  text: string;
  used?: number;
  limit?: number;
  checkedAt: string;
}

export interface Ctx {
  config: ProviderConfig;
  secret: string;
  signal?: AbortSignal;
}

export interface ImageRequest {
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  model?: string;
  seed?: number;
}

export interface ImageResult {
  data: Buffer;
  mime: string;
  model: string;
  units?: number;
}

export interface VideoRequest {
  prompt: string;
  negativePrompt?: string;
  aspect: '9:16' | '16:9' | '1:1';
  durationSeconds: number;
  model?: string;
  image?: { data: Buffer; mime: string };
}

export interface VideoResult {
  data: Buffer;
  mime: string;
  model: string;
  durationSeconds: number;
}

export interface WordTiming {
  text: string;
  start: number;
  end: number;
}

export interface SpeechRequest {
  text: string;
  voiceId: string;
  model?: string;
  settings: Record<string, any>;
  previousText?: string;
  nextText?: string;
}

export interface SpeechResult {
  audio: Buffer;
  /** file extension without dot: mp3 | wav */
  format: string;
  /** Word timings if the provider returns them */
  words?: WordTiming[];
  model: string;
}

export interface Voice {
  id: string;
  name: string;
  language?: string;
  previewUrl?: string | null;
  labels?: Record<string, string>;
}

export interface TextRequest {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  model?: string;
}

export interface ProviderAdapter {
  meta: ProviderMeta;
  getModels(cap: Capability, ctx: Ctx): Promise<ModelInfo[]>;
  /** Cheap check that credentials/binaries work. Throws with a readable message if not. */
  checkAvailability(ctx: Ctx): Promise<{ ok: true; detail: string }>;
  getQuota?(ctx: Ctx): Promise<QuotaStatus>;
  estimateCost(cap: Capability, input: { count?: number; chars?: number; seconds?: number; model?: string; width?: number; height?: number }, ctx: Ctx): CostEstimate;
  generateImage?(req: ImageRequest, ctx: Ctx): Promise<ImageResult>;
  generateVideo?(req: VideoRequest, ctx: Ctx, onProgress?: (msg: string) => void): Promise<VideoResult>;
  getVoices?(ctx: Ctx): Promise<Voice[]>;
  generateSpeech?(req: SpeechRequest, ctx: Ctx): Promise<SpeechResult>;
  generateJson?<T>(req: TextRequest, ctx: Ctx): Promise<T>;
  /** Word timings for existing audio + its transcript (forced alignment or transcription). */
  alignWords?(audioFile: string, transcript: string, language: string | undefined, ctx: Ctx): Promise<WordTiming[]>;
}

/** Thrown when a provider ran out of free quota / was rate limited, so the router can try the next free provider. */
export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
  }
}
