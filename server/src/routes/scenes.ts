import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { id } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getProjectOr404, invalidateFrom } from '../services/projects.js';
import { enqueue } from '../services/jobs.js';
import { preflight } from '../providers/router.js';
import { SECTIONS, MOTIONS, TRANSITIONS } from '../services/analysis.js';
import { listVersions, restoreVersion, snapshot } from '../services/versions.js';
import { getSettings } from '../services/settings.js';
import { wordCount } from '../lib/text.js';

export const scenesRouter = Router({ mergeParams: true });
/** Project id from the parent route (/api/projects/:id). */
const pid = (req: { params: unknown }) => String((req.params as Record<string, string>).id);

const approvalSchema = z.object({ provider: z.string(), maxUsd: z.number().min(0) }).optional();

scenesRouter.post('/analyze', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  if (!p.script.trim()) throw badRequest('Paste the script first.');
  const body = z.object({ provider: z.string().optional(), approval: approvalSchema }).parse(req.body ?? {});
  await preflight({ capability: 'text', provider: body.provider, approval: body.approval, estimateInput: { chars: p.script.length * 1.3 + 2500 } });
  const job = await enqueue('analyze', p.id, body);
  res.status(202).json({ job });
});

const sceneFields = z
  .object({
    section: z.enum(SECTIONS),
    title: z.string().max(120),
    dialogue: z.string().max(5000),
    visualDescription: z.string().max(4000),
    imagePrompt: z.string().max(4000),
    videoPrompt: z.string().max(4000),
    negativePrompt: z.string().max(2000),
    camera: z.string().max(200),
    motion: z.enum(MOTIONS),
    lighting: z.string().max(300),
    location: z.string().max(300),
    mood: z.string().max(300),
    transition: z.enum(TRANSITIONS),
    onScreenText: z.string().max(200),
    estDuration: z.number().min(0.3).max(120),
    mediaType: z.enum(['image', 'video']),
    imageStatus: z.enum(['ready', 'approved', 'rejected']),
    imageAssetId: z.string().nullable(),
    videoAssetId: z.string().nullable(),
  })
  .partial();

async function sceneOr404(projectId: string, sceneId: string) {
  const s = await prisma.scene.findFirst({ where: { id: sceneId, projectId } });
  if (!s) throw notFound('Scene not found');
  return s;
}

async function renumber(projectId: string) {
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  await prisma.$transaction(scenes.map((s, i) => prisma.scene.update({ where: { id: s.id }, data: { order: i } })));
}

/** Dialogue edits make voice + timing stale. */
async function dialogueChanged(projectId: string) {
  await invalidateFrom(projectId, 'voice');
}

scenesRouter.patch('/scenes/:sceneId', async (req, res) => {
  const s = await sceneOr404(pid(req), req.params.sceneId);
  const parsed = sceneFields.safeParse(req.body ?? {});
  if (!parsed.success) throw badRequest('Invalid scene', parsed.error.issues);
  const data: Record<string, unknown> = { ...parsed.data };
  for (const key of ['imageAssetId', 'videoAssetId'] as const) {
    const assetId = parsed.data[key];
    if (assetId) {
      const a = await prisma.asset.findFirst({ where: { id: assetId, projectId: s.projectId } });
      if (!a) throw badRequest('Asset does not belong to this project');
      if (key === 'imageAssetId') data.imageStatus = 'ready';
      if (key === 'videoAssetId') data.videoStatus = 'ready';
    }
  }
  if (parsed.data.dialogue !== undefined && parsed.data.dialogue !== s.dialogue) {
    const settings = await getSettings();
    data.estDuration = Math.round((wordCount(parsed.data.dialogue) / settings.wordsPerSecond + 0.3) * 10) / 10;
    data.audioStatus = s.audioAssetId ? 'stale' : s.audioStatus;
    await dialogueChanged(s.projectId);
  }
  const updated = await prisma.scene.update({ where: { id: s.id }, data });
  res.json({ scene: updated });
});

scenesRouter.post('/scenes', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ afterOrder: z.number().int().optional(), dialogue: z.string().max(5000).default(''), section: z.enum(SECTIONS).default('main') }).parse(req.body ?? {});
  const scenes = await prisma.scene.findMany({ where: { projectId: p.id }, orderBy: { order: 'asc' } });
  const insertAt = body.afterOrder === undefined ? scenes.length : body.afterOrder + 1;
  await prisma.$transaction(scenes.filter((s) => s.order >= insertAt).map((s) => prisma.scene.update({ where: { id: s.id }, data: { order: s.order + 1 } })));
  const settings = await getSettings();
  const scene = await prisma.scene.create({
    data: {
      id: id('scn_'),
      projectId: p.id,
      order: insertAt,
      section: body.section,
      title: `Scene ${insertAt + 1}`,
      dialogue: body.dialogue,
      estDuration: Math.max(1.5, Math.round((wordCount(body.dialogue) / settings.wordsPerSecond + 0.3) * 10) / 10),
      negativePrompt: 'text, letters, watermark, logo, blurry, low quality',
    },
  });
  await renumber(p.id);
  if (body.dialogue) await dialogueChanged(p.id);
  res.status(201).json({ scene });
});

scenesRouter.delete('/scenes/:sceneId', async (req, res) => {
  const s = await sceneOr404(pid(req), req.params.sceneId);
  await snapshot(s.projectId, `Before deleting "${s.title}"`);
  await prisma.scene.delete({ where: { id: s.id } });
  await renumber(s.projectId);
  await dialogueChanged(s.projectId);
  res.json({ ok: true });
});

scenesRouter.post('/scenes/reorder', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const ids = z.array(z.string()).parse(req.body?.ids);
  const scenes = await prisma.scene.findMany({ where: { projectId: p.id } });
  if (ids.length !== scenes.length || !scenes.every((s) => ids.includes(s.id))) throw badRequest('Reorder must list every scene once');
  await prisma.$transaction(ids.map((sid, i) => prisma.scene.update({ where: { id: sid }, data: { order: i } })));
  await dialogueChanged(p.id);
  res.json({ ok: true });
});

/** Splits a scene's dialogue at a character position into two scenes. Text is not changed. */
scenesRouter.post('/scenes/:sceneId/split', async (req, res) => {
  const s = await sceneOr404(pid(req), req.params.sceneId);
  const at = z.number().int().min(1).max(s.dialogue.length - 1).parse(req.body?.at);
  const first = s.dialogue.slice(0, at).trim();
  const second = s.dialogue.slice(at).trim();
  if (!first || !second) throw badRequest('Split point must leave text on both sides');
  await snapshot(s.projectId, `Before splitting "${s.title}"`);
  const settings = await getSettings();
  const est = (t: string) => Math.round((wordCount(t) / settings.wordsPerSecond + 0.3) * 10) / 10;
  const later = await prisma.scene.findMany({ where: { projectId: s.projectId, order: { gt: s.order } } });
  const { id: _omit, createdAt: _c, updatedAt: _u, ...rest } = s;
  await prisma.$transaction([
    ...later.map((x) => prisma.scene.update({ where: { id: x.id }, data: { order: x.order + 1 } })),
    prisma.scene.update({ where: { id: s.id }, data: { dialogue: first, estDuration: est(first), audioStatus: s.audioAssetId ? 'stale' : s.audioStatus } }),
    prisma.scene.create({
      data: { ...rest, id: id('scn_'), order: s.order + 1, title: `${s.title} (2)`, dialogue: second, estDuration: est(second), imageAssetId: null, imageStatus: 'none', audioAssetId: null, audioStatus: 'none', videoAssetId: null, videoStatus: 'none', startTime: null, endTime: null },
    }),
  ]);
  await dialogueChanged(s.projectId);
  res.json({ ok: true });
});

scenesRouter.post('/scenes/:sceneId/merge-next', async (req, res) => {
  const s = await sceneOr404(pid(req), req.params.sceneId);
  const next = await prisma.scene.findFirst({ where: { projectId: s.projectId, order: s.order + 1 } });
  if (!next) throw badRequest('This is the last scene');
  await snapshot(s.projectId, `Before merging "${s.title}"`);
  const dialogue = `${s.dialogue} ${next.dialogue}`.trim();
  await prisma.$transaction([
    prisma.scene.update({ where: { id: s.id }, data: { dialogue, estDuration: s.estDuration + next.estDuration, audioStatus: s.audioAssetId ? 'stale' : s.audioStatus } }),
    prisma.scene.delete({ where: { id: next.id } }),
  ]);
  await renumber(s.projectId);
  await dialogueChanged(s.projectId);
  res.json({ ok: true });
});

// ---------- Version history ----------

scenesRouter.get('/versions', async (req, res) => {
  await getProjectOr404(pid(req));
  res.json({ versions: await listVersions(pid(req)) });
});

scenesRouter.post('/versions', async (req, res) => {
  await getProjectOr404(pid(req));
  const label = z.string().max(120).default('Saved version').parse(req.body?.label ?? 'Saved version');
  res.status(201).json({ version: await snapshot(pid(req), label) });
});

scenesRouter.post('/versions/:versionId/restore', async (req, res) => {
  await getProjectOr404(pid(req));
  await restoreVersion(pid(req), req.params.versionId);
  res.json({ ok: true });
});
