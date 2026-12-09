import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { prisma } from '../db.js';
import {
  createProject,
  getProjectFull,
  getProjectOr404,
  serializeProject,
  serializeAsset,
  serializeJob,
  setStage,
  STAGES,
  DEFAULT_OPTIONS,
  type Stage,
} from '../services/projects.js';
import { badRequest, notFound } from '../lib/errors.js';
import { absPath, projectDir, relPath, removeQuietly, tmpDir } from '../lib/storage.js';
import { probe } from '../lib/ffmpeg.js';
import { id } from '../lib/crypto.js';
import { cancelJob } from '../services/jobs.js';
import { parseJson } from '../db.js';

export const projectsRouter = Router();

projectsRouter.get('/', async (_req, res) => {
  const projects = await prisma.project.findMany({ orderBy: { updatedAt: 'desc' } });
  const counts = await prisma.scene.groupBy({ by: ['projectId'], _count: { _all: true } });
  const renders = await prisma.asset.findMany({ where: { kind: 'render' }, orderBy: { createdAt: 'desc' } });
  const thumbs = await prisma.asset.findMany({ where: { kind: { in: ['image', 'upload_image'] } }, orderBy: { createdAt: 'asc' } });
  res.json({
    projects: projects.map((p) => {
      const s = serializeProject(p);
      return {
        id: s.id,
        name: s.name,
        mode: s.mode,
        aspect: s.aspect,
        stages: s.stages,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        sceneCount: counts.find((c) => c.projectId === p.id)?._count._all ?? 0,
        lastRender: serializeAsset(renders.find((r) => r.projectId === p.id)),
        thumbnail: serializeAsset(thumbs.find((t) => t.projectId === p.id)),
        scriptPreview: p.script.slice(0, 140),
      };
    }),
  });
});

const createBody = z.object({
  name: z.string().max(120).default(''),
  script: z.string().max(50000).default(''),
  mode: z.enum(['manual', 'auto']).default('manual'),
  aspect: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
});

projectsRouter.post('/', async (req, res) => {
  const b = createBody.safeParse(req.body ?? {});
  if (!b.success) throw badRequest('Invalid project', b.error.issues);
  const p = await createProject(b.data.name, b.data.script, b.data.mode, b.data.aspect);
  res.status(201).json({ project: p });
});

projectsRouter.get('/:id', async (req, res) => {
  res.json(await getProjectFull(req.params.id));
});

const optionsSchema = z
  .object({
    autoApproveStoryboard: z.boolean(),
    sceneGap: z.number().min(0).max(3),
    captions: z.boolean(),
    captionStyle: z.enum(['bold', 'clean', 'karaoke']),
    captionFont: z.enum(['Poppins', 'Noto Sans Devanagari']),
    captionPosition: z.number().min(0.05).max(0.95),
    captionSize: z.number().min(0.5).max(2),
    captionColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    highlightColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    visualStyle: z.string().max(1000),
  })
  .partial();

const updateBody = z
  .object({
    name: z.string().max(120),
    script: z.string().max(50000),
    mode: z.enum(['manual', 'auto']),
    aspect: z.enum(['9:16', '16:9', '1:1']),
    options: optionsSchema,
  })
  .partial();

projectsRouter.patch('/:id', async (req, res) => {
  const p = await getProjectOr404(req.params.id);
  const b = updateBody.safeParse(req.body ?? {});
  if (!b.success) throw badRequest('Invalid update', b.error.issues);
  const data: Record<string, unknown> = {};
  if (b.data.name !== undefined) data.name = b.data.name;
  if (b.data.mode !== undefined) data.mode = b.data.mode;
  if (b.data.aspect !== undefined) data.aspect = b.data.aspect;
  if (b.data.options) {
    data.options = JSON.stringify({ ...DEFAULT_OPTIONS, ...parseJson(p.options, {}), ...b.data.options });
  }
  if (b.data.script !== undefined && b.data.script !== p.script) {
    data.script = b.data.script;
    const stages = parseJson<Record<string, any>>(p.stages, {});
    stages.script = { status: b.data.script.trim() ? 'done' : 'pending', at: new Date().toISOString() };
    if (stages.analyze) stages.analyze = { status: 'pending', at: new Date().toISOString() };
    data.stages = JSON.stringify(stages);
  }
  const updated = await prisma.project.update({ where: { id: p.id }, data });
  res.json({ project: serializeProject(updated) });
});

projectsRouter.delete('/:id', async (req, res) => {
  const p = await getProjectOr404(req.params.id);
  await prisma.project.delete({ where: { id: p.id } });
  removeQuietly(projectDir(p.id));
  res.json({ ok: true });
});

projectsRouter.post('/:id/stages/:stage', async (req, res) => {
  const stage = req.params.stage as Stage;
  if (!STAGES.includes(stage)) throw badRequest('Unknown stage');
  const status = z.enum(['pending', 'done', 'approved']).parse(req.body?.status ?? 'approved');
  await getProjectOr404(req.params.id);
  res.json({ stages: await setStage(req.params.id, stage, status) });
});

projectsRouter.get('/:id/jobs', async (req, res) => {
  const jobs = await prisma.job.findMany({ where: { projectId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  res.json({ jobs: jobs.map(serializeJob) });
});

projectsRouter.post('/:id/jobs/:jobId/cancel', async (req, res) => {
  await cancelJob(req.params.jobId);
  res.json({ ok: true });
});

// ---------- Uploads (images, video clips, music, sound effects, voiceover) ----------

const upload = multer({
  dest: tmpDir('uploads'),
  limits: { fileSize: 500 * 1024 * 1024 },
});

const UPLOAD_KINDS = ['upload_image', 'upload_video', 'music', 'sfx', 'voice_full', 'voice_scene'] as const;

projectsRouter.post('/:id/uploads', upload.single('file'), async (req, res) => {
  const p = await getProjectOr404(String(req.params.id));
  const file = req.file;
  if (!file) throw badRequest('No file uploaded');
  try {
    const ext0 = path.extname(file.originalname).toLowerCase();
    const MIME: Record<string, string> = {
      '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
      '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
      '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
    };
    const mime = !file.mimetype || file.mimetype === 'application/octet-stream' ? (MIME[ext0] ?? 'application/octet-stream') : file.mimetype;
    let kind = String(req.body?.kind ?? '');
    if (!kind) kind = mime.startsWith('image/') ? 'upload_image' : mime.startsWith('video/') ? 'upload_video' : 'music';
    if (!UPLOAD_KINDS.includes(kind as any)) throw badRequest('Unsupported upload kind');
    const info = await probe(file.path);
    if (kind === 'upload_image' && !info.hasVideo) throw badRequest('File is not a readable image');
    if (kind === 'upload_video' && !info.hasVideo) throw badRequest('File is not a readable video');
    if (['music', 'sfx', 'voice_full', 'voice_scene'].includes(kind) && !info.hasAudio) throw badRequest('File has no audio');
    const sceneId = req.body?.sceneId ? String(req.body.sceneId) : null;
    if (sceneId && !(await prisma.scene.findFirst({ where: { id: sceneId, projectId: p.id } }))) throw badRequest('Scene not found');
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 6) || '.bin';
    const assetId = id('ast_');
    const dest = path.join(projectDir(p.id, 'uploads'), `${assetId}${ext}`);
    fs.renameSync(file.path, dest);
    const asset = await prisma.asset.create({
      data: {
        id: assetId,
        projectId: p.id,
        kind,
        path: relPath(dest),
        mime,
        duration: kind === 'upload_image' ? null : info.duration,
        width: info.width ?? null,
        height: info.height ?? null,
        sceneId,
        meta: JSON.stringify({ originalName: file.originalname.slice(0, 200), source: 'upload' }),
      },
    });
    if (sceneId && kind === 'upload_image') {
      await prisma.scene.update({ where: { id: sceneId }, data: { imageAssetId: asset.id, imageStatus: 'ready', imageError: null } });
    } else if (sceneId && kind === 'upload_video') {
      await prisma.scene.update({ where: { id: sceneId }, data: { videoAssetId: asset.id, videoStatus: 'ready', mediaType: 'video', videoError: null } });
    }
    res.status(201).json({ asset: serializeAsset(asset) });
  } finally {
    removeQuietly(file.path);
  }
});

projectsRouter.delete('/:id/assets/:assetId', async (req, res) => {
  const a = await prisma.asset.findFirst({ where: { id: req.params.assetId, projectId: req.params.id } });
  if (!a) throw notFound('Asset not found');
  await prisma.asset.delete({ where: { id: a.id } });
  removeQuietly(absPath(a.path));
  res.json({ ok: true });
});
