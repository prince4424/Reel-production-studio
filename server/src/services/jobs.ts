import { prisma } from '../db.js';
import { id } from '../lib/crypto.js';
import { log, redact } from '../lib/logger.js';

export interface JobContext {
  jobId: string;
  projectId: string | null;
  input: any;
  signal: AbortSignal;
  progress: (fraction: number, message?: string) => Promise<void>;
}

type Handler = (ctx: JobContext) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const controllers = new Map<string, AbortController>();
const queue: string[] = [];
let running = 0;
const MAX_CONCURRENT = 2;

export function registerJob(type: string, handler: Handler) {
  handlers.set(type, handler);
}

export async function enqueue(type: string, projectId: string | null, input: unknown = {}) {
  if (!handlers.has(type)) throw new Error(`Unknown job type ${type}`);
  const job = await prisma.job.create({
    data: { id: id('job_'), type, projectId, input: JSON.stringify(input ?? {}), status: 'queued' },
  });
  queue.push(job.id);
  setImmediate(pump);
  return job;
}

export async function cancelJob(jobId: string) {
  const c = controllers.get(jobId);
  if (c) c.abort();
  const idx = queue.indexOf(jobId);
  if (idx >= 0) queue.splice(idx, 1);
  await prisma.job.updateMany({
    where: { id: jobId, status: { in: ['queued', 'running', 'waiting'] } },
    data: { status: 'cancelled', message: 'Cancelled by user' },
  });
}

export function activeJobIds() {
  return [...controllers.keys()];
}

async function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const jobId = queue.shift()!;
    running++;
    run(jobId).finally(() => {
      running--;
      setImmediate(pump);
    });
  }
}

async function run(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job || job.status !== 'queued') return;
  const handler = handlers.get(job.type)!;
  const controller = new AbortController();
  controllers.set(jobId, controller);
  let lastWrite = 0;
  const ctx: JobContext = {
    jobId,
    projectId: job.projectId,
    input: JSON.parse(job.input || '{}'),
    signal: controller.signal,
    progress: async (fraction, message) => {
      const now = Date.now();
      if (now - lastWrite < 400 && fraction < 1 && !message) return;
      lastWrite = now;
      await prisma.job.update({
        where: { id: jobId },
        data: { progress: Math.max(0, Math.min(1, fraction)), ...(message !== undefined ? { message } : {}) },
      });
    },
  };
  try {
    await prisma.job.update({ where: { id: jobId }, data: { status: 'running', message: 'Started' } });
    const result = await handler(ctx);
    if (controller.signal.aborted) return;
    const r = (result ?? {}) as any;
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: r?.__status ?? 'done',
        progress: r?.__status === 'waiting' ? undefined : 1,
        message: r?.__message ?? 'Completed',
        result: JSON.stringify(result ?? {}),
      },
    });
  } catch (e: any) {
    const msg = redact(e?.message ?? e);
    if (controller.signal.aborted) {
      await prisma.job.update({ where: { id: jobId }, data: { status: 'cancelled', message: 'Cancelled' } });
    } else {
      log.error(`Job ${job.type} ${jobId} failed:`, msg);
      await prisma.job.update({ where: { id: jobId }, data: { status: 'error', error: msg, message: 'Failed' } });
    }
  } finally {
    controllers.delete(jobId);
  }
}

/** Jobs left "running" by a crash/restart cannot resume: mark them failed. */
export async function recoverJobs() {
  await prisma.job.updateMany({
    where: { status: { in: ['queued', 'running'] } },
    data: { status: 'error', error: 'Interrupted by a server restart. Please run it again.', message: 'Interrupted' },
  });
}
