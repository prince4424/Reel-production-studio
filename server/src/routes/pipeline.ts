import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { getProjectOr404, STAGES } from '../services/projects.js';
import { enqueue } from '../services/jobs.js';

export const pipelineRouter = Router({ mergeParams: true });
const pid = (req: { params: unknown }) => String((req.params as Record<string, string>).id);

/** One-click / "Continue automatically": runs the remaining stages with free providers only. */
pipelineRouter.post('/pipeline', async (req, res) => {
  const p = await getProjectOr404(pid(req));
  const body = z.object({ from: z.enum(STAGES).optional() }).parse(req.body ?? {});
  if (!p.script.trim()) throw badRequest('Paste a script first.');
  const running = await prisma.job.count({ where: { projectId: p.id, type: 'pipeline', status: { in: ['queued', 'running'] } } });
  if (running) throw badRequest('The automatic pipeline is already running for this project.');
  // A paused run is replaced by the new one
  await prisma.job.updateMany({ where: { projectId: p.id, type: 'pipeline', status: 'waiting' }, data: { status: 'done', message: 'Continued' } });
  res.status(202).json({ job: await enqueue('pipeline', p.id, body) });
});
