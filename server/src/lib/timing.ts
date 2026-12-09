/**
 * Pure timing functions (unit tested): audio edit time-maps and word-to-scene alignment.
 */
import { normWord } from './text.js';

export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface Interval {
  start: number;
  end: number;
}

// ---------------------------------------------------------------------------
// Audio edit time map: trim + kept segments (after silence shortening) + speed.
// ---------------------------------------------------------------------------

export interface EditPlan {
  /** Segments of the ORIGINAL audio that are kept, in order (seconds) */
  keep: Interval[];
  speed: number;
}

/** Output duration of an edit plan. */
export function plannedDuration(plan: EditPlan) {
  return plan.keep.reduce((a, k) => a + (k.end - k.start), 0) / plan.speed;
}

/** Maps a time in the original audio to the edited audio. Times inside a removed part snap to the cut. */
export function mapTime(plan: EditPlan, t: number): number {
  let acc = 0;
  for (const k of plan.keep) {
    if (t < k.start) return acc / plan.speed;
    if (t <= k.end) return (acc + (t - k.start)) / plan.speed;
    acc += k.end - k.start;
  }
  return acc / plan.speed;
}

export function mapWords(plan: EditPlan, words: Word[]): Word[] {
  return words.map((w) => ({ text: w.text, start: round3(mapTime(plan, w.start)), end: round3(mapTime(plan, w.end)) }));
}

/**
 * Builds the kept segments. Silences longer than `minSilence` are shortened to
 * `keepSilence` on each side, but a cut never overlaps a known word (speech is never removed).
 * Trimming is clamped so it cannot cut into the first or last word.
 */
export function buildEditPlan(opts: {
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;
  removeSilence: boolean;
  silences: Interval[];
  minSilence: number;
  keepSilence: number;
  words?: Word[];
}): { plan: EditPlan; warnings: string[]; removedSeconds: number } {
  const warnings: string[] = [];
  const words = (opts.words ?? []).filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
  let start = Math.max(0, opts.trimStart);
  let end = Math.max(start + 0.1, opts.duration - Math.max(0, opts.trimEnd));
  if (words.length) {
    const first = Math.min(...words.map((w) => w.start));
    const last = Math.max(...words.map((w) => w.end));
    if (start > first) {
      warnings.push(`Start trim reduced to ${first.toFixed(2)} s so the first word is not cut.`);
      start = Math.max(0, first - 0.02);
    }
    if (end < last) {
      warnings.push(`End trim reduced so the last word is not cut.`);
      end = Math.min(opts.duration, last + 0.05);
    }
  }
  let keep: Interval[] = [{ start, end }];
  let removed = 0;
  if (opts.removeSilence) {
    const cuts: Interval[] = [];
    for (const s of opts.silences) {
      const len = s.end - s.start;
      if (len <= opts.minSilence) continue;
      let c: Interval | null = { start: s.start + opts.keepSilence, end: s.end - opts.keepSilence };
      // Never cut where a word is known to be spoken
      for (const w of words) {
        if (!c) break;
        if (w.end <= c.start || w.start >= c.end) continue;
        if (w.start - c.start > c.end - w.end) c = { start: c.start, end: Math.min(c.end, w.start) };
        else c = { start: Math.max(c.start, w.end), end: c.end };
        if (c.end - c.start < 0.05) c = null;
      }
      if (c && c.end - c.start >= 0.05) cuts.push(c);
    }
    keep = subtract({ start, end }, cuts);
    removed = (end - start) - keep.reduce((a, k) => a + k.end - k.start, 0);
  }
  return { plan: { keep, speed: Math.min(2, Math.max(0.5, opts.speed || 1)) }, warnings, removedSeconds: round3(removed) };
}

function subtract(range: Interval, cuts: Interval[]): Interval[] {
  const out: Interval[] = [];
  let cur = range.start;
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (c.end <= cur || c.start >= range.end) continue;
    if (c.start > cur) out.push({ start: cur, end: c.start });
    cur = Math.max(cur, c.end);
  }
  if (cur < range.end) out.push({ start: cur, end: range.end });
  return out.filter((k) => k.end - k.start > 0.01);
}

/** Parses `silencedetect` output from FFmpeg stderr. */
export function parseSilences(stderr: string, duration: number): Interval[] {
  const out: Interval[] = [];
  let open: number | null = null;
  for (const line of stderr.split('\n')) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (s) open = Math.max(0, Number(s[1]));
    if (e && open !== null) {
      out.push({ start: open, end: Number(e[1]) });
      open = null;
    }
  }
  if (open !== null) out.push({ start: open, end: duration });
  return out;
}

// ---------------------------------------------------------------------------
// Word alignment: expected scene words vs. timed words from TTS / transcription.
// ---------------------------------------------------------------------------

function similar(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  const d = levenshtein(a, b);
  return d / Math.max(a.length, b.length) <= 0.34;
}

function levenshtein(a: string, b: string) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Global alignment of expected tokens to observed tokens; returns observed index per expected token (or -1). */
export function alignTokens(expected: string[], observed: string[]): number[] {
  const n = expected.length;
  const m = observed.length;
  const GAP = 1;
  const cost = new Float32Array((n + 1) * (m + 1));
  const W = m + 1;
  for (let i = 0; i <= n; i++) cost[i * W] = i * GAP;
  for (let j = 0; j <= m; j++) cost[j] = j * GAP;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = similar(expected[i - 1], observed[j - 1]) ? 0 : 1.4;
      cost[i * W + j] = Math.min(cost[(i - 1) * W + j - 1] + sub, cost[(i - 1) * W + j] + GAP, cost[i * W + j - 1] + GAP);
    }
  }
  const map = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const here = cost[i * W + j];
    const sub = similar(expected[i - 1], observed[j - 1]) ? 0 : 1.4;
    if (Math.abs(here - (cost[(i - 1) * W + j - 1] + sub)) < 1e-4) {
      if (sub === 0) map[i - 1] = j - 1;
      i--;
      j--;
    } else if (Math.abs(here - (cost[(i - 1) * W + j] + GAP)) < 1e-4) i--;
    else j--;
  }
  return map;
}

export interface SceneTiming {
  start: number;
  end: number;
  /** fraction of this scene's words that were matched to audio */
  confidence: number;
}

/**
 * Scene boundaries from timed words. Scene i starts at its first matched word; the first scene starts at 0
 * and the last ends at the audio end, so the whole narration is always covered.
 * Unmatched scenes are interpolated by text length.
 */
export function sceneTimings(sceneTexts: string[], words: Word[], audioDuration: number): SceneTiming[] {
  const expected: string[] = [];
  const owner: number[] = [];
  sceneTexts.forEach((t, si) => {
    for (const w of t.split(/\s+/)) {
      const n = normWord(w);
      if (n) {
        expected.push(n);
        owner.push(si);
      }
    }
  });
  const observed = words.map((w) => normWord(w.text));
  const map = alignTokens(expected, observed);
  const n = sceneTexts.length;
  const starts: (number | null)[] = new Array(n).fill(null);
  const matched = new Array(n).fill(0);
  const totals = new Array(n).fill(0);
  expected.forEach((_, k) => {
    const si = owner[k];
    totals[si]++;
    if (map[k] >= 0) {
      matched[si]++;
      if (starts[si] === null) starts[si] = words[map[k]].start;
    }
  });
  // Interpolate missing starts by character share between known anchors.
  const chars = sceneTexts.map((t) => Math.max(1, t.replace(/\s+/g, '').length));
  starts[0] = 0;
  for (let i = 1; i < n; i++) {
    if (starts[i] !== null && starts[i]! < starts[i - 1]!) starts[i] = null; // keep monotonic
    if (starts[i] !== null) continue;
    let j = i;
    while (j < n && starts[j] === null) j++;
    const left = starts[i - 1]!;
    const right = j < n ? starts[j]! : audioDuration;
    const span = chars.slice(i - 1, j).reduce((a, b) => a + b, 0);
    let acc = chars[i - 1];
    for (let k = i; k < j; k++) {
      starts[k] = left + ((right - left) * acc) / span;
      acc += chars[k];
    }
    i = j - 1;
  }
  return starts.map((s, i) => ({
    start: round3(s!),
    end: round3(i < n - 1 ? starts[i + 1]! : audioDuration),
    confidence: totals[i] ? matched[i] / totals[i] : 0,
  }));
}

/** Estimated word timings: spreads words over speech regions (audio minus silences) by length. */
export function estimateWords(text: string, duration: number, silences: Interval[]): Word[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const speech = subtract({ start: 0, end: duration }, silences.filter((s) => s.end - s.start > 0.25));
  const regions = speech.length ? speech : [{ start: 0, end: duration }];
  const total = regions.reduce((a, r) => a + r.end - r.start, 0);
  const weights = tokens.map((t) => Math.max(1, t.replace(/[^\p{L}\p{N}\p{M}]/gu, '').length) + 1.5);
  const sum = weights.reduce((a, b) => a + b, 0);
  const words: Word[] = [];
  let pos = 0; // position within concatenated speech time
  const toReal = (p: number) => {
    let acc = 0;
    for (const r of regions) {
      const len = r.end - r.start;
      if (p <= acc + len) return r.start + (p - acc);
      acc += len;
    }
    return regions[regions.length - 1].end;
  };
  tokens.forEach((t, i) => {
    const len = (weights[i] / sum) * total;
    words.push({ text: t, start: round3(toReal(pos)), end: round3(toReal(pos + len * 0.92)) });
    pos += len;
  });
  return words;
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}
