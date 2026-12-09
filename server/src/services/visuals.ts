import fs from 'node:fs';
import path from 'node:path';
import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { AppError, badRequest } from '../lib/errors.js';
import { projectDir, relPath, absPath } from '../lib/storage.js';
import { probe, runFfmpeg } from '../lib/ffmpeg.js';
import { route, type PaidApproval } from '../providers/router.js';
import { registerJob } from './jobs.js';
import { DEFAULT_OPTIONS, isApproved, setStage, type ProjectOptions } from './projects.js';
import { generationSize, stillFilter, videoFilter, frameSize } from './motion.js';
import type { Project, Scene } from '../generated/prisma/client.js';

export function buildImagePrompt(p: Project, s: Scene) {
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) };
  const analysis = parseJson<Record<string, string>>(p.analysis, {});
  const style = [options.visualStyle, analysis.styleBible && analysis.styleBible !== options.visualStyle ? analysis.styleBible : '']
    .filter(Boolean)
    .join('. ');
  const parts = [
    s.imagePrompt || s.visualDescription || s.dialogue,
    s.location && `Location: ${s.location}`,
    s.lighting && `Lighting: ${s.lighting}`,
    s.mood && `Mood: ${s.mood}`,
    style && `Visual style: ${style}`,
    `${p.aspect === '16:9' ? 'Horizontal 16:9' : p.aspect === '1:1' ? 'Square' : 'Vertical 9:16'} composition, subject well framed for a phone screen. No text, letters, captions, logos or watermarks.`,
  ];
  return parts.filter(Boolean).join('. ').replace(/\.\./g, '.');
}

export function buildVideoPrompt(p: Project, s: Scene) {
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) };
  return [s.videoPrompt || s.imagePrompt || s.visualDescription, s.camera && `Camera: ${s.camera}`, `Style: ${options.visualStyle}`, 'No text or watermarks.']
    .filter(Boolean)
    .join('. ');
}

async function saveAsset(projectId: string, sceneId: string | null, kind: string, data: Buffer, mime: string, meta: Record<string, unknown>) {
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('jpeg') ? 'jpg' : mime.includes('mp4') ? 'mp4' : 'bin';
  const assetId = id('ast_');
  const file = path.join(projectDir(projectId, kind === 'image' ? 'images' : 'videos'), `${assetId}.${ext}`);
  fs.writeFileSync(file, data);
  const info = await probe(file).catch(() => null);
  if (!info || !info.hasVideo) {
    fs.rmSync(file, { force: true });
    throw new AppError(502, 'The provider returned a file that is not a readable image or video.');
  }
  return prisma.asset.create({
    data: {
      id: assetId,
      projectId,
      sceneId,
      kind,
      path: relPath(file),
      mime,
      width: info.width ?? null,
      height: info.height ?? null,
      duration: kind === 'image' ? null : info.duration,
      meta: JSON.stringify(meta),
    },
  });
}

/** Generates one image for one scene through the router (free-first, approval-checked). */
export async function generateSceneImage(projectId: string, sceneId: string, opts: { provider?: string; approval?: PaidApproval; signal?: AbortSignal }) {
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  const s = await prisma.scene.findFirst({ where: { id: sceneId, projectId } });
  if (!p || !s) throw badRequest('Scene not found');
  const prompt = buildImagePrompt(p, s);
  const size = generationSize(p.aspect);
  await prisma.scene.update({ where: { id: s.id }, data: { imageStatus: 'generating', imageError: null } });
  try {
    const r = await route({
      capability: 'image',
      projectId,
      provider: opts.provider,
      approval: opts.approval,
      allowFallback: true,
      estimateInput: { count: 1, ...size },
      signal: opts.signal,
      run: async (adapter, ctx) => {
        const img = await adapter.generateImage!({ prompt, negativePrompt: s.negativePrompt, width: size.width, height: size.height }, ctx);
        return { result: img, model: img.model, units: img.units };
      },
    });
    const asset = await saveAsset(projectId, s.id, 'image', r.result.data, r.result.mime, {
      source: 'generated',
      provider: r.provider,
      providerName: r.providerName,
      model: r.model,
      prompt,
      free: r.free,
    });
    await prisma.scene.update({ where: { id: s.id }, data: { imageAssetId: asset.id, imageStatus: 'ready', imageError: null } });
    return asset;
  } catch (e: any) {
    await prisma.scene.update({ where: { id: s.id }, data: { imageStatus: 'error', imageError: String(e?.message ?? e).slice(0, 500) } });
    throw e;
  }
}

registerJob('image', async (ctx) => {
  const asset = await generateSceneImage(ctx.projectId!, ctx.input.sceneId, { provider: ctx.input.provider, approval: ctx.input.approval, signal: ctx.signal });
  return { assetId: asset.id, __message: 'Image ready' };
});

/** Batch: only after the scene plan (storyboard prompts) is approved. */
registerJob('images', async (ctx) => {
  const projectId = ctx.projectId!;
  if (!(await isApproved(projectId, 'scenes'))) throw new AppError(409, 'Approve the scenes and image prompts first (Scenes step), then generate images in a batch.');
  const where: any = { projectId };
  if (Array.isArray(ctx.input.sceneIds) && ctx.input.sceneIds.length) where.id = { in: ctx.input.sceneIds };
  else if (ctx.input.onlyMissing !== false) where.OR = [{ imageAssetId: null }, { imageStatus: { in: ['error', 'rejected'] } }];
  const scenes = await prisma.scene.findMany({ where, orderBy: { order: 'asc' } });
  await prisma.scene.updateMany({ where: { id: { in: scenes.map((s) => s.id) } }, data: { imageStatus: 'queued' } });
  let done = 0;
  const failures: string[] = [];
  for (const s of scenes) {
    if (ctx.signal.aborted) break;
    await ctx.progress(done / scenes.length, `Image ${done + 1} of ${scenes.length}`);
    try {
      await generateSceneImage(projectId, s.id, { provider: ctx.input.provider, approval: ctx.input.approval, signal: ctx.signal });
    } catch (e: any) {
      failures.push(`Scene ${s.order + 1}: ${e.message}`);
      // Stop the batch on a hard block (free-only, approval) instead of repeating it for every scene.
      if ([402, 403, 503].includes(e?.status)) break;
    }
    done++;
  }
  await prisma.scene.updateMany({ where: { projectId, imageStatus: 'queued' }, data: { imageStatus: 'none' } });
  const remaining = await prisma.scene.count({ where: { projectId, imageAssetId: null } });
  if (!remaining) await setStage(projectId, 'images', 'done');
  if (failures.length && failures.length === scenes.length) throw new AppError(502, failures.slice(0, 3).join(' | '));
  return { generated: done - failures.length, failures, __message: failures.length ? `${done - failures.length} images, ${failures.length} failed` : `${done} images ready` };
});

export async function generateSceneVideo(projectId: string, sceneId: string, opts: { provider: string; approval?: PaidApproval; useImage: boolean; duration: number; signal?: AbortSignal; onProgress?: (m: string) => void }) {
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  const s = await prisma.scene.findFirst({ where: { id: sceneId, projectId } });
  if (!p || !s) throw badRequest('Scene not found');
  let image: { data: Buffer; mime: string } | undefined;
  if (opts.useImage) {
    const a = s.imageAssetId ? await prisma.asset.findUnique({ where: { id: s.imageAssetId } }) : null;
    if (!a) throw badRequest('This scene has no image yet. Generate or upload one, or use text-to-video.');
    image = { data: fs.readFileSync(absPath(a.path)), mime: a.mime };
  }
  await prisma.scene.update({ where: { id: s.id }, data: { videoStatus: 'generating', videoError: null } });
  try {
    const prompt = buildVideoPrompt(p, s);
    const r = await route({
      capability: 'video',
      projectId,
      provider: opts.provider,
      approval: opts.approval,
      estimateInput: { count: 1, seconds: opts.duration },
      signal: opts.signal,
      run: async (adapter, ctx) => {
        const v = await adapter.generateVideo!({ prompt, negativePrompt: s.negativePrompt, aspect: p.aspect as any, durationSeconds: opts.duration, image }, ctx, opts.onProgress);
        return { result: v, model: v.model };
      },
    });
    const asset = await saveAsset(projectId, s.id, 'video', r.result.data, r.result.mime, { source: 'generated', provider: r.provider, providerName: r.providerName, model: r.model, prompt, free: r.free });
    await prisma.scene.update({ where: { id: s.id }, data: { videoAssetId: asset.id, videoStatus: 'ready', mediaType: 'video', videoError: null } });
    return asset;
  } catch (e: any) {
    await prisma.scene.update({ where: { id: s.id }, data: { videoStatus: 'error', videoError: String(e?.message ?? e).slice(0, 500) } });
    throw e;
  }
}

registerJob('video', async (ctx) => {
  const asset = await generateSceneVideo(ctx.projectId!, ctx.input.sceneId, {
    provider: ctx.input.provider,
    approval: ctx.input.approval,
    useImage: !!ctx.input.useImage,
    duration: Number(ctx.input.duration ?? 5),
    signal: ctx.signal,
    onProgress: (m) => void ctx.progress(0.5, m),
  });
  return { assetId: asset.id, __message: 'Video clip ready' };
});

/** Small 540p preview of one scene's visual (animated still or video), so motion can be judged on a phone. */
export async function renderScenePreview(projectId: string, sceneId: string, durationOverride?: number) {
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  const s = await prisma.scene.findFirst({ where: { id: sceneId, projectId } });
  if (!p || !s) throw badRequest('Scene not found');
  const assetId = s.mediaType === 'video' && s.videoAssetId ? s.videoAssetId : s.imageAssetId;
  const a = assetId ? await prisma.asset.findUnique({ where: { id: assetId } }) : null;
  if (!a) throw badRequest('This scene has no image or video yet.');
  const full = frameSize(p.aspect, '720p');
  const W = Math.round((full.W * 0.75) / 2) * 2;
  const H = Math.round((full.H * 0.75) / 2) * 2;
  const duration = Math.max(1, Math.min(20, durationOverride ?? (s.endTime != null && s.startTime != null ? s.endTime - s.startTime : s.estDuration)));
  const out = path.join(projectDir(projectId, 'previews'), `${s.id}.mp4`);
  const isVideo = a.kind.includes('video');
  const args = isVideo
    ? ['-i', absPath(a.path), '-vf', videoFilter({ W, H, fps: 30, duration, sourceDuration: a.duration ?? duration, offset: 0 }), '-an']
    : ['-loop', '1', '-framerate', '30', '-t', String(duration), '-i', absPath(a.path), '-vf', stillFilter({ W, H, duration, fps: 30, motion: s.motion })];
  await runFfmpeg([...args, '-t', String(duration), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', '+faststart', out], { totalDuration: duration });
  const existing = await prisma.asset.findFirst({ where: { projectId, sceneId: s.id, kind: 'preview' } });
  if (existing) await prisma.asset.update({ where: { id: existing.id }, data: { duration, meta: JSON.stringify({ motion: s.motion, source: a.id, at: Date.now() }) } });
  return (
    existing ??
    prisma.asset.create({
      data: { id: id('ast_'), projectId, sceneId: s.id, kind: 'preview', path: relPath(out), mime: 'video/mp4', width: W, height: H, duration, meta: JSON.stringify({ motion: s.motion, source: a.id, at: Date.now() }) },
    })
  );
}
