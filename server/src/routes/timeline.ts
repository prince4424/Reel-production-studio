import { Router } from 'express';
import { z } from 'zod';
import { prisma, parseJson } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { getProjectOr404, setStage } from '../services/projects.js';
import { buildTimeline, ensureCoverage, toSrt, type Timeline } from '../services/timeline.js';
import { snapshot } from '../services/versions.js';
import { enqueue } from '../services/jobs.js';
import '../services/render.js';

export const timelineRouter = Router({ mergeParams: true });
const pid = (req: { params: unknown }) => String((req.params as Record<string, string>).id);

const word = z.object({ text: z.string().max(200), start: z.number(), end: z.number() });
const clip = z.object({
  id: z.string().max(40),
  trackId: z.string().max(40),
  start: z.number().min(0).max(3600),
  duration: z.number().min(0.05).max(3600),
  offset: z.number().min(0).max(3600).optional(),
  assetId: z.string().max(40).nullable().optional(),
  sceneId: z.string().max(40).nullable().optional(),
  text: z.string().max(500).optional(),
  words: z.array(word).max(50).optional(),
  props: z.record(z.string(), z.any()).optional(),
});
const timelineSchema = z.object({
  version: z.literal(1),
  duration: z.number().min(0),
  tracks: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string(), muted: z.boolean().optional(), volume: z.number().min(0).max(2).optional() })).max(20),
  clips: z.array(clip).max(3000),
  generatedAt: z.string().optional(),
});

timelineRouter.post('/timeline/build', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  res.json({ timeline: await buildTimeline(p.id) });
});

let saves = 0;
timelineRouter.put('/timeline', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const parsed = timelineSchema.safeParse(req.body?.timeline);
  if (!parsed.success) throw badRequest('Invalid timeline', parsed.error.issues.slice(0, 5));
  const tl = parsed.data as Timeline;
  const assetIds = new Set((await prisma.asset.findMany({ where: { projectId: p.id }, select: { id: true } })).map((a) => a.id));
  for (const c of tl.clips) if (c.assetId && !assetIds.has(c.assetId)) throw badRequest('Timeline references media from another project');
  const { extended } = ensureCoverage(tl);
  await prisma.project.update({ where: { id: p.id }, data: { timeline: JSON.stringify(tl) } });
  if (++saves % 15 === 0) await snapshot(p.id, 'Timeline autosave');
  await setStage(p.id, 'preview', 'pending');
  res.json({ ok: true, duration: tl.duration, extended });
});

timelineRouter.get('/captions.srt', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const tl = parseJson<Timeline>(p.timeline, { version: 1, duration: 0, tracks: [], clips: [] });
  res.type('application/x-subrip');
  res.attachment(`${p.name.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'captions'}.srt`);
  res.send(toSrt(tl));
});

timelineRouter.post('/render', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z
    .object({
      resolution: z.enum(['720p', '1080p']).default('1080p'),
      fps: z.union([z.literal(30), z.literal(60)]).default(30),
      aspect: z.enum(['9:16', '16:9', '1:1']).optional(),
      preview: z.boolean().default(false),
    })
    .parse(req.body ?? {});
  const running = await prisma.job.count({ where: { projectId: p.id, type: 'render', status: { in: ['queued', 'running'] } } });
  if (running) throw badRequest('A render is already running for this project.');
  res.status(202).json({ job: await enqueue('render', p.id, body) });
});
