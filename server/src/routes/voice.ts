import { Router } from 'express';
import { z } from 'zod';
import { prisma, parseJson } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getProjectOr404, serializeAsset, DEFAULT_PROCESSING, invalidateFrom } from '../services/projects.js';
import { enqueue } from '../services/jobs.js';
import { preflight } from '../providers/router.js';
import { voiceSample } from '../services/voice.js';

export const voiceRouter = Router({ mergeParams: true });
const pid = (req: { params: unknown }) => String((req.params as Record<string, string>).id);
const approval = z.object({ provider: z.string(), maxUsd: z.number().min(0) }).optional();

const voiceSettings = z
  .object({
    provider: z.string().max(40),
    voiceId: z.string().max(200),
    voiceName: z.string().max(200),
    model: z.string().max(100),
    stability: z.number().min(0).max(1),
    similarity: z.number().min(0).max(1),
    style: z.number().min(0).max(1),
    speakerBoost: z.boolean(),
    nativeSpeed: z.number().min(0.7).max(1.2),
    languageCode: z.string().max(10),
  })
  .partial();

const processing = z
  .object({
    speed: z.number().min(0.5).max(2),
    trimStart: z.number().min(0).max(60),
    trimEnd: z.number().min(0).max(60),
    fadeIn: z.number().min(0).max(5),
    fadeOut: z.number().min(0).max(5),
    removeSilence: z.boolean(),
    minSilence: z.number().min(0.2).max(5),
    keepSilence: z.number().min(0.05).max(1),
    silenceDb: z.number().min(-70).max(-20),
  })
  .partial();

/** Saves voice choice / processing. Processing changes re-run quickly from the raw audio (no new API calls). */
voiceRouter.put('/voice/settings', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ voiceMode: z.enum(['full', 'scene']).optional(), voiceSettings: voiceSettings.optional(), audioProcessing: processing.optional(), reprocess: z.boolean().default(true) }).parse(req.body ?? {});
  const data: Record<string, unknown> = {};
  if (body.voiceMode) data.voiceMode = body.voiceMode;
  if (body.voiceSettings) data.voiceSettings = JSON.stringify({ ...parseJson(p.voiceSettings, {}), ...body.voiceSettings });
  if (body.audioProcessing) data.audioProcessing = JSON.stringify({ ...DEFAULT_PROCESSING, ...parseJson(p.audioProcessing, {}), ...body.audioProcessing });
  const updated = await prisma.project.update({ where: { id: p.id }, data });
  let job = null;
  const hasAudio = (updated.voiceMode === 'full' && parseJson<any>(updated.voiceSettings, {}).rawAssetId) || (updated.voiceMode === 'scene' && (await prisma.scene.count({ where: { projectId: p.id, audioAssetId: { not: null } } })));
  if (body.audioProcessing && body.reprocess && hasAudio) {
    job = await enqueue('voice_process', p.id, {});
    await invalidateFrom(p.id, 'timeline');
  }
  res.json({ ok: true, job });
});

voiceRouter.post('/voice/full', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ provider: z.string().optional(), approval, aligner: z.string().optional() }).parse(req.body ?? {});
  const scenes = await prisma.scene.findMany({ where: { projectId: p.id } });
  if (!scenes.length) throw badRequest('Create the scenes first.');
  const chars = scenes.reduce((a, s) => a + s.dialogue.length, 0);
  await preflight({ capability: 'voice', provider: body.provider || parseJson<any>(p.voiceSettings, {}).provider || undefined, approval: body.approval, estimateInput: { chars } });
  await prisma.project.update({ where: { id: p.id }, data: { voiceMode: 'full' } });
  res.status(202).json({ job: await enqueue('voice_full', p.id, body) });
});

voiceRouter.post('/voice/scenes', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ provider: z.string().optional(), approval, sceneIds: z.array(z.string()).optional() }).parse(req.body ?? {});
  const scenes = await prisma.scene.findMany({ where: { projectId: p.id, ...(body.sceneIds?.length ? { id: { in: body.sceneIds } } : {}) } });
  if (!scenes.length) throw badRequest('No scenes to voice.');
  const chars = scenes.reduce((a, s) => a + s.dialogue.length, 0);
  await preflight({ capability: 'voice', provider: body.provider || parseJson<any>(p.voiceSettings, {}).provider || undefined, approval: body.approval, estimateInput: { chars } });
  await prisma.project.update({ where: { id: p.id }, data: { voiceMode: 'scene' } });
  if (body.sceneIds?.length) await prisma.scene.updateMany({ where: { id: { in: body.sceneIds } }, data: { audioStatus: 'queued' } });
  res.status(202).json({ job: await enqueue('voice_scenes', p.id, body) });
});

/** Use an uploaded file as the full narration (manual / offline workflow). */
voiceRouter.post('/voice/use-upload', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ assetId: z.string(), aligner: z.string().optional(), approval }).parse(req.body ?? {});
  const a = await prisma.asset.findFirst({ where: { id: body.assetId, projectId: p.id, kind: 'voice_full' } });
  if (!a) throw notFound('Uploaded voiceover not found');
  await prisma.asset.update({ where: { id: a.id }, data: { kind: 'voice_raw' } });
  await prisma.project.update({ where: { id: p.id }, data: { voiceMode: 'full', voiceSettings: JSON.stringify({ ...parseJson(p.voiceSettings, {}), rawAssetId: a.id }) } });
  if (body.aligner) await preflight({ capability: 'align', provider: body.aligner, approval: body.approval, estimateInput: { seconds: a.duration ?? 60 } });
  res.status(202).json({ job: await enqueue('voice_process', p.id, { aligner: body.aligner, approval: body.approval, realign: true }) });
});

/** Use an uploaded file as one scene's narration. */
voiceRouter.post('/voice/scenes/:sceneId/use-upload', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ assetId: z.string() }).parse(req.body ?? {});
  const a = await prisma.asset.findFirst({ where: { id: body.assetId, projectId: p.id, kind: 'voice_scene' } });
  if (!a) throw notFound('Uploaded audio not found');
  await prisma.asset.update({ where: { id: a.id }, data: { kind: 'voice_scene_raw', sceneId: req.params.sceneId } });
  await prisma.scene.update({ where: { id: req.params.sceneId }, data: { audioAssetId: a.id, audioStatus: 'ready' } });
  await prisma.project.update({ where: { id: p.id }, data: { voiceMode: 'scene' } });
  res.status(202).json({ job: await enqueue('voice_process', p.id, {}) });
});

/** Re-run alignment (e.g. with a better aligner) without regenerating the voice. */
voiceRouter.post('/voice/realign', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ aligner: z.string().optional(), approval }).parse(req.body ?? {});
  const raw = parseJson<any>(p.voiceSettings, {}).rawAssetId;
  if (!raw) throw badRequest('There is no full voiceover to align.');
  const a = await prisma.asset.findUnique({ where: { id: raw } });
  await preflight({ capability: 'align', provider: body.aligner, approval: body.approval, estimateInput: { seconds: a?.duration ?? 60 } });
  res.status(202).json({ job: await enqueue('voice_process', p.id, { ...body, realign: true }) });
});

voiceRouter.post('/voice/sample', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ provider: z.string().optional(), voiceId: z.string(), text: z.string().min(1).max(200), approval }).parse(req.body ?? {});
  await preflight({ capability: 'voice', provider: body.provider, approval: body.approval, estimateInput: { chars: body.text.length } });
  res.json({ asset: serializeAsset(await voiceSample(p.id, body)) });
});

/** Manual correction of scene boundaries (full-narration mode). starts[i] = start of scene i; first is always 0. */
voiceRouter.post('/align/boundaries', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const starts = z.array(z.number().min(0)).parse(req.body?.starts);
  const scenes = await prisma.scene.findMany({ where: { projectId: p.id }, orderBy: { order: 'asc' } });
  if (starts.length !== scenes.length) throw badRequest('One start time per scene is required');
  const full = p.fullVoiceAssetId ? await prisma.asset.findUnique({ where: { id: p.fullVoiceAssetId } }) : null;
  const end = full?.duration ?? Math.max(...starts) + 3;
  starts[0] = 0;
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] <= starts[i - 1] + 0.2) throw badRequest(`Scene ${i + 1} must start at least 0.2 s after scene ${i}.`);
    if (starts[i] >= end) throw badRequest(`Scene ${i + 1} starts after the narration ends.`);
  }
  await prisma.$transaction(
    scenes.map((s, i) => prisma.scene.update({ where: { id: s.id }, data: { startTime: starts[i], endTime: i < scenes.length - 1 ? starts[i + 1] : end, alignSource: 'manual' } })),
  );
  await invalidateFrom(p.id, 'timeline');
  res.json({ ok: true });
});
