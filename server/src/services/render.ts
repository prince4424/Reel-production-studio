import fs from 'node:fs';
import path from 'node:path';
import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { absPath, projectDir, relPath, removeQuietly, tmpDir } from '../lib/storage.js';
import { probe, runFfmpeg } from '../lib/ffmpeg.js';
import { config } from '../config.js';
import { registerJob } from './jobs.js';
import { DEFAULT_OPTIONS, setStage, type ProjectOptions } from './projects.js';
import { buildTimeline, ensureCoverage, type Clip, type Timeline } from './timeline.js';
import { frameSize, stillFilter, videoFilter } from './motion.js';
import { buildAss } from './ass.js';
import type { Asset } from '../generated/prisma/client.js';

export interface RenderOptions {
  resolution: '720p' | '1080p';
  fps: 30 | 60;
  aspect?: '9:16' | '16:9' | '1:1';
  preview?: boolean;
}

const XFADE = new Set(['fade', 'fadeblack', 'dissolve', 'slideleft', 'slideup', 'circleopen', 'zoomin']);
const f3 = (n: number) => n.toFixed(3);

interface Segment {
  kind: 'image' | 'video' | 'black';
  asset?: Asset;
  clip?: Clip;
  /** timeline slot length (until the next segment starts) */
  slot: number;
  /** transition INTO this segment */
  transition: string;
  td: number;
}

/** Visual segments that tile [0, total): clips in order, black for gaps, overlaps clipped. */
export function planSegments(visuals: Clip[], total: number, assets: Map<string, Asset>): Segment[] {
  const sorted = [...visuals].sort((a, b) => a.start - b.start);
  const segs: Segment[] = [];
  let t = 0;
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (c.start >= total - 0.02) break;
    if (c.start > t + 0.02) {
      segs.push({ kind: 'black', slot: c.start - t, transition: 'none', td: 0 });
      t = c.start;
    }
    const next = sorted[i + 1];
    const end = Math.min(total, c.start + c.duration, next ? Math.max(next.start, t + 0.1) : Infinity);
    const slot = Math.max(0.1, end - t);
    const a = c.assetId ? assets.get(c.assetId) : undefined;
    const tr = c.props?.transition && XFADE.has(c.props.transition) ? c.props.transition : 'none';
    segs.push({ kind: !a ? 'black' : a.kind.includes('video') ? 'video' : 'image', asset: a, clip: c, slot, transition: segs.length ? tr : 'none', td: Math.min(1.5, Math.max(0.1, c.props?.transitionDuration ?? 0.35)) });
    t += slot;
  }
  if (total - t > 0.02) segs.push({ kind: 'black', slot: total - t, transition: 'none', td: 0 });
  // A transition can't be longer than half of either neighbour
  segs.forEach((s, i) => {
    if (s.transition === 'none' || i === 0) return;
    s.td = Math.min(s.td, segs[i - 1].slot / 2, s.slot / 2);
    if (s.td < 0.05) s.transition = 'none';
  });
  return segs;
}

export async function renderProject(projectId: string, opts: RenderOptions, onProgress: (f: number, msg?: string) => Promise<void>, signal?: AbortSignal) {
  let project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  let tl = parseJson<Timeline>(project.timeline, { version: 1, duration: 0, tracks: [], clips: [] });
  if (!tl.clips?.length) {
    await onProgress(0.02, 'Building timeline from scenes');
    tl = await buildTimeline(projectId);
    project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  }
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(project.options, {}) };
  const { extended } = ensureCoverage(tl);
  const total = tl.duration;
  if (total < 0.5) throw new AppError(422, 'The timeline is empty.');
  const kindOf = (c: Clip) => tl.tracks.find((t) => t.id === c.trackId)?.kind ?? c.trackId;
  const assets = new Map((await prisma.asset.findMany({ where: { projectId } })).map((a) => [a.id, a]));
  for (const c of tl.clips) {
    if (c.assetId && !assets.has(c.assetId)) throw new AppError(422, `A ${kindOf(c)} clip at ${c.start.toFixed(1)} s points to a deleted file. Replace or delete it on the timeline.`);
    if (c.assetId && !fs.existsSync(absPath(assets.get(c.assetId)!.path))) throw new AppError(422, `Media file missing on disk for the ${kindOf(c)} clip at ${c.start.toFixed(1)} s.`);
  }

  const aspect = opts.aspect ?? (project.aspect as RenderOptions['aspect']) ?? '9:16';
  let { W, H } = frameSize(aspect!, opts.resolution);
  if (opts.preview) {
    W = Math.round((W / 2) / 2) * 2;
    H = Math.round((H / 2) / 2) * 2;
  }
  const fps = opts.preview ? 30 : opts.fps;
  const work = tmpDir(`render-${id()}`);
  const warnings: string[] = [];
  if (extended > 0.05) warnings.push(`The last picture was held ${extended.toFixed(1)} s longer so the narration is not cut off.`);

  try {
    const inputs: string[] = [];
    const filters: string[] = [];
    let n = 0;

    // ---------------- video ----------------
    const segs = planSegments(tl.clips.filter((c) => kindOf(c) === 'video'), total, assets);
    if (!segs.length) segs.push({ kind: 'black', slot: total, transition: 'none', td: 0 });
    const labels: string[] = [];
    segs.forEach((s, i) => {
      const extra = segs[i + 1]?.transition !== 'none' && segs[i + 1] ? segs[i + 1].td : 0;
      const len = s.slot + extra;
      const label = `v${i}`;
      if (s.kind === 'image') {
        inputs.push('-loop', '1', '-framerate', String(fps), '-t', f3(len), '-i', absPath(s.asset!.path));
        filters.push(`[${n}:v]${stillFilter({ W, H, duration: len, fps, motion: s.clip?.props?.motion ?? 'zoom_in', amount: s.clip?.props?.motionAmount })},settb=AVTB[${label}]`);
      } else if (s.kind === 'video') {
        const offset = s.clip?.offset ?? 0;
        inputs.push('-ss', f3(offset), '-i', absPath(s.asset!.path));
        filters.push(`[${n}:v]${videoFilter({ W, H, fps, duration: len, sourceDuration: s.asset!.duration ?? len, offset })},settb=AVTB[${label}]`);
      } else {
        inputs.push('-f', 'lavfi', '-t', f3(len), '-i', `color=c=black:s=${W}x${H}:r=${fps}`);
        filters.push(`[${n}:v]format=yuv420p,setsar=1,settb=AVTB[${label}]`);
      }
      labels.push(label);
      n++;
    });
    let cur = labels[0];
    let offset = segs[0].slot;
    for (let i = 1; i < segs.length; i++) {
      const out = `x${i}`;
      if (segs[i].transition === 'none') filters.push(`[${cur}][${labels[i]}]concat=n=2:v=1:a=0[${out}]`);
      else filters.push(`[${cur}][${labels[i]}]xfade=transition=${segs[i].transition}:duration=${f3(segs[i].td)}:offset=${f3(offset)}[${out}]`);
      // concat appends the full previous length: trim tails so cuts land exactly on slots
      offset += segs[i].slot;
      cur = out;
    }

    // captions + text overlays
    const hasText = tl.clips.some((c) => (kindOf(c) === 'caption' && options.captions) || kindOf(c) === 'text');
    let vout = cur;
    if (hasText) {
      const assFile = path.join(work, 'subs.ass');
      fs.writeFileSync(assFile, buildAss(tl, options, W, H, kindOf));
      filters.push(`[${cur}]ass=filename='${assFile}':fontsdir='${config.fontsDir}'[vtxt]`);
      vout = 'vtxt';
    }
    filters.push(`[${vout}]trim=duration=${f3(total)},setpts=PTS-STARTPTS,format=yuv420p[vout]`);

    // ---------------- audio ----------------
    const audioClips = tl.clips.filter((c) => ['voice', 'voice_scene', 'music', 'sfx'].includes(kindOf(c)) && c.assetId && !tl.tracks.find((t) => t.id === c.trackId)?.muted);
    const voiceLabels: string[] = [];
    const musicLabels: { label: string; duck: boolean }[] = [];
    const otherLabels: string[] = [];
    for (const c of audioClips) {
      const a = assets.get(c.assetId!)!;
      const info = await probe(absPath(a.path));
      if (!info.hasAudio) continue;
      const kind = kindOf(c);
      const track = tl.tracks.find((t) => t.id === c.trackId);
      if (c.props?.loop) inputs.push('-stream_loop', '-1');
      inputs.push('-i', absPath(a.path));
      const vol = (c.props?.volume ?? 1) * (track?.volume ?? 1);
      const chain = [
        `atrim=start=${f3(c.offset ?? 0)}:duration=${f3(c.duration)}`,
        'asetpts=PTS-STARTPTS',
        'aformat=sample_rates=48000:channel_layouts=stereo',
        `volume=${vol.toFixed(3)}`,
      ];
      if (c.props?.fadeIn) chain.push(`afade=t=in:d=${f3(Math.min(c.props.fadeIn, c.duration / 2))}`);
      if (c.props?.fadeOut) chain.push(`afade=t=out:st=${f3(Math.max(0, c.duration - c.props.fadeOut))}:d=${f3(Math.min(c.props.fadeOut, c.duration / 2))}`);
      const delay = Math.round(c.start * 1000);
      if (delay > 0) chain.push(`adelay=${delay}:all=1`);
      const label = `a${n}`;
      filters.push(`[${n}:a]${chain.join(',')}[${label}]`);
      if (kind === 'voice' || kind === 'voice_scene') voiceLabels.push(label);
      else if (kind === 'music') musicLabels.push({ label, duck: !!c.props?.duck });
      else otherLabels.push(label);
      n++;
    }
    const mixInputs: string[] = [];
    let voiceBus: string | null = null;
    if (voiceLabels.length) {
      filters.push(`${voiceLabels.map((l) => `[${l}]`).join('')}amix=inputs=${voiceLabels.length}:normalize=0:duration=longest[voicebus]`);
      voiceBus = 'voicebus';
    }
    const ducked = musicLabels.filter((m) => m.duck);
    if (voiceBus && ducked.length) {
      filters.push(`[voicebus]asplit=2[voicemix][voicekey]`);
      filters.push(`${ducked.map((m) => `[${m.label}]`).join('')}amix=inputs=${ducked.length}:normalize=0:duration=longest[duckmusic]`);
      filters.push(`[duckmusic][voicekey]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=400:makeup=1[musicducked]`);
      mixInputs.push('voicemix', 'musicducked');
    } else if (voiceBus) mixInputs.push('voicebus');
    if (!(voiceBus && ducked.length)) mixInputs.push(...ducked.map((m) => m.label));
    mixInputs.push(...musicLabels.filter((m) => !m.duck).map((m) => m.label), ...otherLabels);
    if (mixInputs.length) {
      filters.push(`${mixInputs.map((l) => `[${l}]`).join('')}amix=inputs=${mixInputs.length}:normalize=0:duration=longest,apad,atrim=duration=${f3(total)},alimiter=limit=0.95[aout]`);
    } else {
      inputs.push('-f', 'lavfi', '-t', f3(total), '-i', 'anullsrc=r=48000:cl=stereo');
      filters.push(`[${n}:a]anull[aout]`);
      n++;
    }

    const script = path.join(work, 'graph.txt');
    fs.writeFileSync(script, filters.join(';\n'));
    const out = path.join(projectDir(projectId, 'renders'), `${opts.preview ? 'preview' : 'reel'}-${Date.now()}.mp4`);
    await onProgress(0.05, `Rendering ${W}×${H} at ${fps} fps`);
    await runFfmpeg(
      [
        ...inputs,
        '-filter_complex_script', script,
        '-map', '[vout]', '-map', '[aout]',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', opts.preview ? '28' : '20', '-pix_fmt', 'yuv420p', '-r', String(fps),
        '-c:a', 'aac', '-b:a', opts.preview ? '128k' : '192k', '-ar', '48000',
        '-movflags', '+faststart', '-t', f3(total),
        out,
      ],
      { totalDuration: total, signal, onProgress: (p) => void onProgress(0.05 + p * 0.9) },
    );

    // Verify the file before calling it done
    const info = await probe(out);
    const narrationEnd = Math.max(0, ...tl.clips.filter((c) => ['voice', 'voice_scene'].includes(kindOf(c))).map((c) => c.start + c.duration));
    if (!info.hasVideo || !info.hasAudio) throw new AppError(500, 'Render finished but the file is missing video or audio.');
    if (info.duration + 0.15 < narrationEnd) throw new AppError(500, `Render is ${info.duration.toFixed(2)} s but the narration is ${narrationEnd.toFixed(2)} s.`);

    if (opts.preview) {
      const olds = await prisma.asset.findMany({ where: { projectId, kind: 'render_preview' } });
      for (const o of olds) {
        await prisma.asset.delete({ where: { id: o.id } });
        removeQuietly(absPath(o.path));
      }
    }
    const asset = await prisma.asset.create({
      data: {
        id: id('ast_'),
        projectId,
        kind: opts.preview ? 'render_preview' : 'render',
        path: relPath(out),
        mime: 'video/mp4',
        duration: info.duration,
        width: info.width ?? W,
        height: info.height ?? H,
        meta: JSON.stringify({ resolution: opts.resolution, fps, aspect, preview: !!opts.preview, warnings, narrationEnd, sizeBytes: fs.statSync(out).size }),
      },
    });
    await setStage(projectId, opts.preview ? 'preview' : 'export', 'done');
    return { asset, warnings };
  } finally {
    removeQuietly(work);
  }
}

registerJob('render', async (ctx) => {
  const { asset, warnings } = await renderProject(ctx.projectId!, ctx.input as RenderOptions, ctx.progress, ctx.signal);
  return { assetId: asset.id, warnings, __message: `${ctx.input.preview ? 'Preview' : 'MP4'} ready (${asset.duration?.toFixed(1)} s, ${asset.width}×${asset.height})` };
});
