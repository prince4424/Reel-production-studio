import fs from 'node:fs';
import path from 'node:path';
import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { AppError, badRequest } from '../lib/errors.js';
import { absPath, projectDir, relPath, removeQuietly, tmpDir } from '../lib/storage.js';
import { ffmpegStderr, probe, runFfmpeg } from '../lib/ffmpeg.js';
import { buildEditPlan, estimateWords, mapWords, parseSilences, plannedDuration, sceneTimings, type EditPlan, type Interval, type Word } from '../lib/timing.js';
import { hasDevanagari } from '../lib/text.js';
import { route, type PaidApproval } from '../providers/router.js';
import type { SpeechResult } from '../providers/types.js';
import { registerJob, type JobContext } from './jobs.js';
import { DEFAULT_OPTIONS, DEFAULT_PROCESSING, setStage, type AudioProcessing, type ProjectOptions } from './projects.js';
import type { Asset, Project } from '../generated/prisma/client.js';

export interface VoiceSettings {
  provider?: string;
  voiceId?: string;
  voiceName?: string;
  model?: string;
  stability?: number;
  similarity?: number;
  style?: number;
  speakerBoost?: boolean;
  /** Provider-side speed (ElevenLabs 0.7–1.2). The 0.5–2.0 speed control is applied later by FFmpeg. */
  nativeSpeed?: number;
  languageCode?: string;
  /** Raw (unprocessed) full narration asset */
  rawAssetId?: string;
}

const CHUNK_CHARS = 2500;

function settingsOf(p: Project) {
  return {
    voice: parseJson<VoiceSettings>(p.voiceSettings, {}),
    processing: { ...DEFAULT_PROCESSING, ...parseJson<Partial<AudioProcessing>>(p.audioProcessing, {}) },
    options: { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) },
  };
}

async function saveVoiceSettings(projectId: string, patch: Partial<VoiceSettings>) {
  const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const v = { ...parseJson<VoiceSettings>(p.voiceSettings, {}), ...patch };
  await prisma.project.update({ where: { id: projectId }, data: { voiceSettings: JSON.stringify(v) } });
}

async function createAudioAsset(projectId: string, sceneId: string | null, kind: string, file: string, meta: Record<string, unknown>) {
  const info = await probe(file);
  if (!info.hasAudio) throw new AppError(502, 'Generated file has no audio');
  return prisma.asset.create({
    data: { id: id('ast_'), projectId, sceneId, kind, path: relPath(file), mime: file.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav', duration: info.duration, meta: JSON.stringify(meta) },
  });
}

export async function detectSilences(file: string, db: number, minDur: number): Promise<Interval[]> {
  const info = await probe(file);
  const stderr = await ffmpegStderr(['-i', file, '-af', `silencedetect=n=${db}dB:d=${minDur}`, '-f', 'null', '-']);
  return parseSilences(stderr, info.duration);
}

/** Speech via the router; all chunks go to the same provider for a consistent voice. */
async function synthesize(project: Project, texts: string[], context: { previous?: string; next?: string }, opts: { provider?: string; approval?: PaidApproval; signal?: AbortSignal }) {
  const { voice } = settingsOf(project);
  const chars = texts.reduce((a, t) => a + t.length, 0);
  const lang = voice.languageCode || (hasDevanagari(texts.join(' ')) ? 'hi' : undefined);
  return route<{ parts: SpeechResult[]; voiceName: string }>({
    capability: 'voice',
    projectId: project.id,
    provider: opts.provider ?? voice.provider ?? undefined,
    approval: opts.approval,
    allowFallback: false, // switching voices mid-narration would be jarring
    estimateInput: { chars },
    signal: opts.signal,
    run: async (adapter, ctx) => {
      if (!adapter.generateSpeech) throw new AppError(400, `${adapter.meta.name} cannot speak.`);
      let voiceId = voice.voiceId ?? '';
      let voiceName = voice.voiceName ?? '';
      if (!voiceId || (adapter.meta.id === 'test') !== (voiceId === 'beep')) {
        const voices = adapter.getVoices ? await adapter.getVoices(ctx) : [];
        const pick = voices.find((v) => (lang === 'hi' ? /hi/i.test(v.language ?? v.id) : true)) ?? voices[0];
        if (!pick) throw new AppError(422, `No voice available from ${adapter.meta.name}. Choose a voice in the Voice step.`);
        voiceId = pick.id;
        voiceName = pick.name;
      }
      const parts: SpeechResult[] = [];
      for (let i = 0; i < texts.length; i++) {
        parts.push(
          await adapter.generateSpeech(
            {
              text: texts[i],
              voiceId,
              model: voice.model,
              settings: { ...voice, languageCode: voice.languageCode },
              previousText: i > 0 ? texts[i - 1] : context.previous,
              nextText: i < texts.length - 1 ? texts[i + 1] : context.next,
            },
            ctx,
          ),
        );
      }
      return { result: { parts, voiceName }, model: parts[0]?.model };
    },
  });
}

/** Concatenates parts into one mono 44.1 kHz WAV; word times are offset per part. */
async function joinParts(parts: SpeechResult[], outFile: string) {
  const dir = tmpDir(`join-${id()}`);
  try {
    const files: string[] = [];
    let offset = 0;
    const words: Word[] = [];
    let allHaveWords = true;
    for (let i = 0; i < parts.length; i++) {
      const f = path.join(dir, `p${i}.${parts[i].format}`);
      fs.writeFileSync(f, parts[i].audio);
      files.push(f);
      const d = (await probe(f)).duration;
      if (parts[i].words?.length) words.push(...parts[i].words!.map((w) => ({ ...w, start: w.start + offset, end: w.end + offset })));
      else allHaveWords = false;
      offset += d;
    }
    const inputs = files.flatMap((f) => ['-i', f]);
    const filter = files.map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=mono[a${i}]`).join(';') + `;${files.map((_, i) => `[a${i}]`).join('')}concat=n=${files.length}:v=0:a=1[out]`;
    await runFfmpeg([...inputs, '-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_s16le', outFile]);
    return { words: allHaveWords ? words : null };
  } finally {
    removeQuietly(dir);
  }
}

/** Applies an edit plan (cuts, speed, fades) to audio with FFmpeg. */
export async function applyPlan(input: string, plan: EditPlan, fadeIn: number, fadeOut: number, outFile: string) {
  const n = plan.keep.length;
  const parts: string[] = ['[0:a]aformat=sample_rates=44100:channel_layouts=mono' + (n > 1 ? `,asplit=${n}${plan.keep.map((_, i) => `[s${i}]`).join('')}` : '[s0]')];
  plan.keep.forEach((k, i) => {
    const len = k.end - k.start;
    const edge = Math.min(0.006, len / 4);
    parts.push(`[s${i}]atrim=start=${k.start.toFixed(4)}:end=${k.end.toFixed(4)},asetpts=PTS-STARTPTS${n > 1 ? `,afade=t=in:d=${edge},afade=t=out:st=${(len - edge).toFixed(4)}:d=${edge}` : ''}[k${i}]`);
  });
  const total = plannedDuration(plan);
  const chain = [n > 1 ? `${plan.keep.map((_, i) => `[k${i}]`).join('')}concat=n=${n}:v=0:a=1` : '[k0]anull'];
  if (Math.abs(plan.speed - 1) > 0.001) chain.push(`atempo=${plan.speed.toFixed(4)}`);
  if (fadeIn > 0) chain.push(`afade=t=in:d=${Math.min(fadeIn, total / 2).toFixed(3)}`);
  if (fadeOut > 0) chain.push(`afade=t=out:st=${Math.max(0, total - fadeOut).toFixed(3)}:d=${Math.min(fadeOut, total / 2).toFixed(3)}`);
  parts.push(chain.join(',') + '[out]');
  await runFfmpeg(['-i', input, '-filter_complex', parts.join(';'), '-map', '[out]', '-c:a', 'pcm_s16le', outFile], { totalDuration: total });
}

/** Word timings for a raw narration: from TTS, else alignment provider, else estimate. */
async function ensureWords(project: Project, raw: Asset, transcript: string, opts: { aligner?: string; approval?: PaidApproval; signal?: AbortSignal; force?: boolean }) {
  const meta = parseJson<Record<string, any>>(raw.meta, {});
  if (meta.words?.length && !opts.force) return { words: meta.words as Word[], source: meta.wordsSource as string };
  const file = absPath(raw.path);
  const r = await route<Word[]>({
    capability: 'align',
    projectId: project.id,
    provider: opts.aligner,
    approval: opts.approval,
    allowFallback: true,
    estimateInput: { seconds: raw.duration ?? 60 },
    signal: opts.signal,
    run: async (adapter, ctx) => {
      if (adapter.meta.id === 'estimate') {
        const sil = await detectSilences(file, -38, 0.25);
        return { result: estimateWords(transcript, raw.duration ?? (await probe(file)).duration, sil), model: 'proportional' };
      }
      const lang = hasDevanagari(transcript) ? 'hi' : undefined;
      return { result: await adapter.alignWords!(file, transcript, lang, ctx), model: ctx.config.models.align ?? '' };
    },
  });
  const source = r.provider === 'estimate' ? 'estimated' : r.provider === 'elevenlabs' ? 'forced' : 'transcribed';
  await prisma.asset.update({ where: { id: raw.id }, data: { meta: JSON.stringify({ ...meta, words: r.result, wordsSource: source, alignedBy: r.providerName }) } });
  return { words: r.result, source };
}

/** Full mode: raw narration → processed narration → scene timings. Fast and offline once words exist. */
export async function processFull(projectId: string, opts: { aligner?: string; approval?: PaidApproval; signal?: AbortSignal; realign?: boolean } = {}) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const { voice, processing } = settingsOf(project);
  if (!voice.rawAssetId) throw badRequest('Generate or upload a full voiceover first.');
  const raw = await prisma.asset.findUnique({ where: { id: voice.rawAssetId } });
  if (!raw) throw badRequest('The voiceover file is missing. Generate or upload it again.');
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  const transcript = scenes.map((s) => s.dialogue).join(' ');
  const { words, source } = await ensureWords(project, raw, transcript, { ...opts, force: opts.realign });

  const file = absPath(raw.path);
  const duration = raw.duration ?? (await probe(file)).duration;
  const silences = processing.removeSilence ? await detectSilences(file, processing.silenceDb, Math.max(0.2, processing.minSilence)) : [];
  const { plan, warnings, removedSeconds } = buildEditPlan({ duration, ...processing, silences, words: source === 'estimated' ? [] : words });
  const out = path.join(projectDir(projectId, 'audio'), `voice-${id()}.wav`);
  await applyPlan(file, plan, processing.fadeIn, processing.fadeOut, out);
  const mapped = mapWords(plan, words);
  const old = project.fullVoiceAssetId ? await prisma.asset.findUnique({ where: { id: project.fullVoiceAssetId } }) : null;
  const rawMeta = parseJson<Record<string, any>>(raw.meta, {});
  const processed = await createAudioAsset(projectId, null, 'voice_full', out, {
    sourceAssetId: raw.id,
    provider: rawMeta.providerName ?? rawMeta.provider ?? (rawMeta.source === 'upload' ? 'Uploaded' : ''),
    voiceName: rawMeta.voiceName,
    words: mapped,
    wordsSource: source,
    processing,
    warnings,
    removedSeconds,
    originalDuration: duration,
  });
  await prisma.project.update({ where: { id: projectId }, data: { fullVoiceAssetId: processed.id, voiceMode: 'full' } });
  if (old && old.id !== raw.id) {
    await prisma.asset.delete({ where: { id: old.id } }).catch(() => {});
    removeQuietly(absPath(old.path));
  }
  const timings = sceneTimings(scenes.map((s) => s.dialogue), mapped, processed.duration ?? plannedDuration(plan));
  await prisma.$transaction(
    scenes.map((s, i) =>
      prisma.scene.update({ where: { id: s.id }, data: { startTime: timings[i].start, endTime: timings[i].end, alignSource: source, audioStatus: 'ready' } }),
    ),
  );
  await setStage(projectId, 'voice', 'done');
  await setStage(projectId, 'align', 'done');
  return { assetId: processed.id, duration: processed.duration, warnings, removedSeconds, wordsSource: source, lowConfidence: timings.filter((t) => t.confidence < 0.5).length };
}

/** Scene mode: process each scene's raw audio and lay scenes end to end. */
export async function processScenes(projectId: string) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const { processing, options } = settingsOf(project);
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  let t = 0;
  const warnings: string[] = [];
  for (const s of scenes) {
    const cur = s.audioAssetId ? await prisma.asset.findUnique({ where: { id: s.audioAssetId } }) : null;
    const curMeta = parseJson<Record<string, any>>(cur?.meta, {});
    const rawId = curMeta.sourceAssetId ?? cur?.id;
    const raw = rawId ? await prisma.asset.findUnique({ where: { id: rawId } }) : null;
    if (!raw) {
      // No audio for this scene: keep its estimated length so the video still covers it.
      await prisma.scene.update({ where: { id: s.id }, data: { startTime: t, endTime: t + s.estDuration, alignSource: 'none' } });
      t += s.estDuration + options.sceneGap;
      continue;
    }
    const file = absPath(raw.path);
    const rawMeta = parseJson<Record<string, any>>(raw.meta, {});
    const duration = raw.duration ?? (await probe(file)).duration;
    const words: Word[] = rawMeta.words ?? estimateWords(s.dialogue, duration, await detectSilences(file, -38, 0.25));
    const silences = processing.removeSilence ? await detectSilences(file, processing.silenceDb, Math.max(0.2, processing.minSilence)) : [];
    const { plan, warnings: w } = buildEditPlan({ duration, ...processing, trimStart: 0, trimEnd: 0, silences, words: rawMeta.words ? words : [] });
    warnings.push(...w.map((x) => `Scene ${s.order + 1}: ${x}`));
    const out = path.join(projectDir(projectId, 'audio'), `scene-${s.id}-${id()}.wav`);
    await applyPlan(file, plan, Math.min(processing.fadeIn, 0.05), Math.min(processing.fadeOut, 0.08), out);
    const processed = await createAudioAsset(projectId, s.id, 'voice_scene', out, {
      sourceAssetId: raw.id,
      provider: rawMeta.providerName ?? (rawMeta.source === 'upload' ? 'Uploaded' : ''),
      voiceName: rawMeta.voiceName,
      words: mapWords(plan, words),
      wordsSource: rawMeta.words ? rawMeta.wordsSource ?? 'tts' : 'estimated',
      processing,
    });
    if (cur && cur.id !== raw.id) {
      await prisma.asset.delete({ where: { id: cur.id } }).catch(() => {});
      removeQuietly(absPath(cur.path));
    }
    const d = processed.duration ?? plannedDuration(plan);
    await prisma.scene.update({ where: { id: s.id }, data: { audioAssetId: processed.id, audioStatus: 'ready', startTime: t, endTime: t + d, alignSource: 'scene' } });
    t += d + options.sceneGap;
  }
  await prisma.project.update({ where: { id: projectId }, data: { voiceMode: 'scene' } });
  const all = await prisma.scene.count({ where: { projectId, audioAssetId: null } });
  if (!all) {
    await setStage(projectId, 'voice', 'done');
    await setStage(projectId, 'align', 'done');
  }
  return { total: t, warnings };
}

// ------------------------------- jobs ----------------------------------------

registerJob('voice_full', async (ctx: JobContext) => {
  const projectId = ctx.projectId!;
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  if (!scenes.length || scenes.some((s) => !s.dialogue.trim())) throw badRequest('Every scene needs narration text before generating the voiceover.');
  // Chunk at scene boundaries
  const chunks: string[] = [];
  for (const s of scenes) {
    const last = chunks[chunks.length - 1];
    if (last && last.length + s.dialogue.length + 1 <= CHUNK_CHARS) chunks[chunks.length - 1] = `${last} ${s.dialogue}`;
    else chunks.push(s.dialogue);
  }
  await ctx.progress(0.1, `Generating speech (${chunks.length} part${chunks.length > 1 ? 's' : ''})`);
  const r = await synthesize(project, chunks, {}, { provider: ctx.input.provider, approval: ctx.input.approval, signal: ctx.signal });
  await ctx.progress(0.6, 'Joining audio');
  const out = path.join(projectDir(projectId, 'audio'), `voice-raw-${id()}.wav`);
  const { words } = await joinParts(r.result.parts, out);
  const raw = await createAudioAsset(projectId, null, 'voice_raw', out, {
    provider: r.provider,
    providerName: r.providerName,
    model: r.model,
    voiceName: r.result.voiceName,
    free: r.free,
    words: words ?? undefined,
    wordsSource: words ? 'tts' : undefined,
  });
  await saveVoiceSettings(projectId, { rawAssetId: raw.id, provider: r.provider });
  await ctx.progress(0.75, words ? 'Timing scenes from voice timestamps' : 'Aligning narration to find scene timing');
  const res = await processFull(projectId, { aligner: ctx.input.aligner, signal: ctx.signal });
  return { ...res, provider: r.providerName, __message: `Voiceover ${res.duration?.toFixed(1)} s (${r.providerName})` };
});

registerJob('voice_scenes', async (ctx: JobContext) => {
  const projectId = ctx.projectId!;
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const all = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  const targets = Array.isArray(ctx.input.sceneIds) && ctx.input.sceneIds.length ? all.filter((s) => ctx.input.sceneIds.includes(s.id)) : all;
  let i = 0;
  for (const s of targets) {
    if (ctx.signal.aborted) break;
    await ctx.progress(i / (targets.length + 1), `Scene ${s.order + 1} of ${all.length}`);
    if (!s.dialogue.trim()) continue;
    await prisma.scene.update({ where: { id: s.id }, data: { audioStatus: 'generating', audioError: null } });
    try {
      const prev = all[s.order - 1]?.dialogue;
      const next = all[s.order + 1]?.dialogue;
      const r = await synthesize(project, [s.dialogue], { previous: prev, next }, { provider: ctx.input.provider, approval: ctx.input.approval, signal: ctx.signal });
      const part = r.result.parts[0];
      const file = path.join(projectDir(projectId, 'audio'), `scene-raw-${s.id}-${id()}.${part.format}`);
      fs.writeFileSync(file, part.audio);
      const raw = await createAudioAsset(projectId, s.id, 'voice_scene_raw', file, {
        provider: r.provider,
        providerName: r.providerName,
        voiceName: r.result.voiceName,
        free: r.free,
        words: part.words,
        wordsSource: part.words ? 'tts' : undefined,
      });
      await prisma.scene.update({ where: { id: s.id }, data: { audioAssetId: raw.id, audioStatus: 'ready' } });
      await saveVoiceSettings(projectId, { provider: r.provider });
    } catch (e: any) {
      await prisma.scene.update({ where: { id: s.id }, data: { audioStatus: 'error', audioError: String(e.message).slice(0, 400) } });
      if ([402, 403, 503].includes(e?.status)) throw e;
    }
    i++;
  }
  await ctx.progress(0.9, 'Processing and timing scenes');
  const res = await processScenes(projectId);
  return { ...res, __message: `${i} scene voiceovers, total ${res.total.toFixed(1)} s` };
});

registerJob('voice_process', async (ctx: JobContext) => {
  const p = await prisma.project.findUniqueOrThrow({ where: { id: ctx.projectId! } });
  if (p.voiceMode === 'scene') {
    const r = await processScenes(p.id);
    return { ...r, __message: `Processed, total ${r.total.toFixed(1)} s` };
  }
  const r = await processFull(p.id, { aligner: ctx.input.aligner, approval: ctx.input.approval, signal: ctx.signal, realign: !!ctx.input.realign });
  return { ...r, __message: `Processed, ${r.duration?.toFixed(1)} s${r.warnings.length ? ` (${r.warnings.length} note)` : ''}` };
});

/** Short sample of a voice (paid voices go through the same approval rules). */
export async function voiceSample(projectId: string, opts: { provider?: string; voiceId: string; text: string; approval?: PaidApproval }) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const patched = { ...project, voiceSettings: JSON.stringify({ ...parseJson(project.voiceSettings, {}), voiceId: opts.voiceId }) } as Project;
  const r = await synthesize(patched, [opts.text.slice(0, 200)], {}, { provider: opts.provider, approval: opts.approval });
  const part = r.result.parts[0];
  const file = path.join(projectDir(projectId, 'audio'), `sample-${id()}.${part.format}`);
  fs.writeFileSync(file, part.audio);
  const old = await prisma.asset.findMany({ where: { projectId, kind: 'voice_sample' } });
  for (const o of old) {
    await prisma.asset.delete({ where: { id: o.id } });
    removeQuietly(absPath(o.path));
  }
  return createAudioAsset(projectId, null, 'voice_sample', file, { provider: r.providerName, voiceName: r.result.voiceName });
}
