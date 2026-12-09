import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { DEFAULT_OPTIONS, setStage, type ProjectOptions } from './projects.js';
import { snapshot } from './versions.js';
import type { Word } from '../lib/timing.js';

export type TrackKind = 'video' | 'voice' | 'voice_scene' | 'music' | 'sfx' | 'caption' | 'text';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted?: boolean;
  volume?: number;
}

export interface Clip {
  id: string;
  trackId: string;
  start: number;
  duration: number;
  offset?: number;
  assetId?: string | null;
  sceneId?: string | null;
  text?: string;
  /** caption word timings relative to clip start */
  words?: Word[];
  props?: Record<string, any>;
}

export interface Timeline {
  version: 1;
  duration: number;
  tracks: Track[];
  clips: Clip[];
  generatedAt?: string;
}

export const TRACKS: Track[] = [
  { id: 'video', kind: 'video', name: 'Images and video' },
  { id: 'text', kind: 'text', name: 'Text overlays' },
  { id: 'caption', kind: 'caption', name: 'Captions' },
  { id: 'voice', kind: 'voice', name: 'Voiceover' },
  { id: 'voice_scene', kind: 'voice_scene', name: 'Scene narration' },
  { id: 'music', kind: 'music', name: 'Music', volume: 1 },
  { id: 'sfx', kind: 'sfx', name: 'Sound effects', volume: 1 },
];

const USER_TRACKS = new Set(['music', 'sfx', 'text']);

/** Groups words into short caption lines (2–4 words, break after punctuation, never longer than ~2.2 s). */
export function captionChunks(words: Word[], maxWords = 4, maxChars = 22): { text: string; start: number; end: number; words: Word[] }[] {
  const out: { text: string; start: number; end: number; words: Word[] }[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of words) {
    const chars = cur.reduce((a, x) => a + x.text.length + 1, 0) + w.text.length;
    if (cur.length && (cur.length >= maxWords || chars > maxChars || w.end - cur[0].start > 2.2)) flush();
    cur.push(w);
    if (/[.!?।,;:]$/.test(w.text)) flush();
  }
  flush();
  // Close tiny gaps so captions don't flicker between words
  for (let i = 0; i < out.length - 1; i++) if (out[i + 1].start - out[i].end < 0.25) out[i].end = out[i + 1].start;
  return out;
}

/** Builds the timeline from scenes, voiceover and captions. User-added music, SFX and text are kept. */
export async function buildTimeline(projectId: string) {
  const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  if (!scenes.length) throw badRequest('Create scenes first.');
  if (scenes.some((s) => s.startTime == null || s.endTime == null)) throw badRequest('Generate or upload the voiceover first so scenes have timing.');
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) };
  const old = parseJson<Partial<Timeline>>(p.timeline, {});
  const kept = (old.clips ?? []).filter((c) => USER_TRACKS.has(c.trackId) && !c.props?.auto);
  const clips: Clip[] = [];

  // Visual track: one clip per scene, cut exactly at the scene's narration start.
  for (const s of scenes) {
    const useVideo = s.mediaType === 'video' && s.videoAssetId;
    clips.push({
      id: id('clp_'),
      trackId: 'video',
      start: s.startTime!,
      duration: Math.max(0.3, s.endTime! - s.startTime!),
      assetId: useVideo ? s.videoAssetId : s.imageAssetId,
      sceneId: s.id,
      offset: 0,
      props: { motion: s.motion, motionAmount: 0.12, transition: s.order === 0 ? 'none' : s.transition, transitionDuration: 0.35 },
    });
  }

  let voiceEnd = 0;
  const words: Word[] = [];
  if (p.voiceMode === 'full' && p.fullVoiceAssetId) {
    const a = await prisma.asset.findUnique({ where: { id: p.fullVoiceAssetId } });
    if (a) {
      clips.push({ id: id('clp_'), trackId: 'voice', start: 0, duration: a.duration ?? 0, offset: 0, assetId: a.id, props: { volume: 1 } });
      voiceEnd = a.duration ?? 0;
      words.push(...(parseJson<Record<string, any>>(a.meta, {}).words ?? []));
    }
  } else {
    for (const s of scenes) {
      const a = s.audioAssetId ? await prisma.asset.findUnique({ where: { id: s.audioAssetId } }) : null;
      if (!a) continue;
      clips.push({ id: id('clp_'), trackId: 'voice_scene', start: s.startTime!, duration: a.duration ?? 0, offset: 0, assetId: a.id, sceneId: s.id, props: { volume: 1 } });
      voiceEnd = Math.max(voiceEnd, s.startTime! + (a.duration ?? 0));
      for (const w of parseJson<Record<string, any>>(a.meta, {}).words ?? []) words.push({ text: w.text, start: w.start + s.startTime!, end: w.end + s.startTime! });
    }
  }

  // Captions from word timings
  for (const c of captionChunks(words)) {
    clips.push({
      id: id('clp_'),
      trackId: 'caption',
      start: round3(c.start),
      duration: round3(Math.max(0.3, c.end - c.start)),
      text: c.text,
      words: c.words.map((w) => ({ text: w.text, start: round3(w.start - c.start), end: round3(w.end - c.start) })),
    });
  }

  // On-screen text suggested by the analysis (e.g. the hook line)
  for (const s of scenes) {
    if (!s.onScreenText.trim() || kept.some((k) => k.trackId === 'text' && k.sceneId === s.id)) continue;
    clips.push({
      id: id('clp_'),
      trackId: 'text',
      start: s.startTime!,
      duration: Math.min(2.5, s.endTime! - s.startTime!),
      text: s.onScreenText,
      sceneId: s.id,
      props: { y: 0.2, size: 1, color: '#ffffff' },
    });
  }

  const all = [...clips, ...kept];
  const tl: Timeline = { version: 1, duration: 0, tracks: TRACKS, clips: all, generatedAt: new Date().toISOString() };
  ensureCoverage(tl, voiceEnd);
  await snapshot(projectId, 'Before rebuilding the timeline');
  await prisma.project.update({ where: { id: projectId }, data: { timeline: JSON.stringify(tl) } });
  await setStage(projectId, 'timeline', 'done');
  void options;
  return tl;
}

/**
 * The visual track must last at least as long as every audio clip, so narration is never cut off.
 * Extends the last visual clip if needed and recomputes the total duration.
 */
export function ensureCoverage(tl: Timeline, minEnd = 0) {
  const ends = tl.clips.map((c) => c.start + c.duration);
  const audioEnd = Math.max(minEnd, ...tl.clips.filter((c) => ['voice', 'voice_scene'].includes(trackKind(tl, c))).map((c) => c.start + c.duration), 0);
  const visuals = tl.clips.filter((c) => trackKind(tl, c) === 'video').sort((a, b) => a.start - b.start);
  let extended = 0;
  if (visuals.length) {
    const last = visuals[visuals.length - 1];
    const visEnd = last.start + last.duration;
    if (visEnd < audioEnd) {
      extended = audioEnd - visEnd;
      last.duration = round3(last.duration + extended);
    }
  }
  tl.duration = round3(Math.max(audioEnd, ...ends, 0.5));
  return { extended };
}

function trackKind(tl: Timeline, c: Clip) {
  return tl.tracks.find((t) => t.id === c.trackId)?.kind ?? c.trackId;
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}

/** SRT from caption clips. */
export function toSrt(tl: Timeline) {
  const fmt = (t: number) => {
    const ms = Math.round(t * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  };
  return tl.clips
    .filter((c) => trackKind(tl, c) === 'caption' && c.text?.trim())
    .sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.start + c.duration)}\n${c.text!.trim()}\n`)
    .join('\n');
}
