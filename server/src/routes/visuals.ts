import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { AppError, notFound } from '../lib/errors.js';
import { getProjectOr404, isApproved, serializeAsset } from '../services/projects.js';
import { enqueue } from '../services/jobs.js';
import { preflight } from '../providers/router.js';
import { generationSize } from '../services/motion.js';
import { renderScenePreview } from '../services/visuals.js';

export const visualsRouter = Router({ mergeParams: true });
const pid = (req: { params: unknown }) => String((req.params as Record<string, string>).id);
const approval = z.object({ provider: z.string(), maxUsd: z.number().min(0) }).optional();

visualsRouter.post('/images', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z
    .object({ sceneIds: z.array(z.string()).optional(), provider: z.string().optional(), approval, onlyMissing: z.boolean().default(true) })
    .parse(req.body ?? {});
  if (!(await isApproved(p.id, 'scenes'))) {
    throw new AppError(409, 'Review and approve the scenes and their image prompts first. Batch generation only runs after that approval. You can still generate single images.', 'storyboard_not_approved');
  }
  const count = body.sceneIds?.length
    ? body.sceneIds.length
    : await prisma.scene.count({ where: { projectId: p.id, ...(body.onlyMissing ? { OR: [{ imageAssetId: null }, { imageStatus: { in: ['error', 'rejected'] } }] } : {}) } });
  if (!count) throw new AppError(409, 'Every scene already has an image. Regenerate single scenes, or choose scenes to redo.');
  try {
    await preflight({ capability: 'image', provider: body.provider, approval: body.approval && { ...body.approval, maxUsd: body.approval.maxUsd / count }, estimateInput: { count: 1, ...generationSize(p.aspect) } });
  } catch (e: any) {
    // Ask for approval of the whole batch, not one image.
    if (e?.code === 'approval_required') {
      const est = e.details.estimate;
      const total = { ...est, usd: est.usd * count, units: est.units * count, note: `${count} images. ${est.note ?? ''}` };
      throw new AppError(402, `${e.details.providerName} is paid. Estimated cost for ${count} images: $${total.usd.toFixed(3)}.`, 'approval_required', { ...e.details, estimate: total });
    }
    throw e;
  }
  const job = await enqueue('images', p.id, { ...body, approval: body.approval && { provider: body.approval.provider, maxUsd: body.approval.maxUsd / count } });
  res.status(202).json({ job, count });
});

visualsRouter.post('/scenes/:sceneId/image', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const s = await prisma.scene.findFirst({ where: { id: req.params.sceneId, projectId: p.id } });
  if (!s) throw notFound('Scene not found');
  const body = z.object({ provider: z.string().optional(), approval }).parse(req.body ?? {});
  await preflight({ capability: 'image', provider: body.provider, approval: body.approval, estimateInput: { count: 1, ...generationSize(p.aspect) } });
  await prisma.scene.update({ where: { id: s.id }, data: { imageStatus: 'queued', imageError: null } });
  const job = await enqueue('image', p.id, { ...body, sceneId: s.id });
  res.status(202).json({ job });
});

visualsRouter.post('/scenes/:sceneId/video', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const s = await prisma.scene.findFirst({ where: { id: req.params.sceneId, projectId: p.id } });
  if (!s) throw notFound('Scene not found');
  const body = z.object({ provider: z.string(), approval, useImage: z.boolean().default(true), duration: z.number().min(2).max(10).default(5) }).parse(req.body ?? {});
  await preflight({ capability: 'video', provider: body.provider, approval: body.approval, estimateInput: { count: 1, seconds: body.duration } });
  await prisma.scene.update({ where: { id: s.id }, data: { videoStatus: 'queued', videoError: null } });
  const job = await enqueue('video', p.id, { ...body, sceneId: s.id });
  res.status(202).json({ job });
});

visualsRouter.post('/scenes/:sceneId/preview', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const asset = await renderScenePreview(p.id, req.params.sceneId, req.body?.duration);
  res.json({ asset: serializeAsset(asset) });
});
