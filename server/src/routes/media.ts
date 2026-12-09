import { Router } from 'express';
import fs from 'node:fs';
import { prisma } from '../db.js';
import { notFound } from '../lib/errors.js';
import { absPath } from '../lib/storage.js';
import { waveformPeaks } from '../lib/ffmpeg.js';

export const mediaRouter = Router();

/** Streams an asset (supports HTTP range requests for audio/video seeking). */
mediaRouter.get('/:assetId', async (req, res) => {
  const a = await prisma.asset.findUnique({ where: { id: req.params.assetId } });
  if (!a) throw notFound('Media not found');
  const file = absPath(a.path);
  if (!fs.existsSync(file)) throw notFound('Media file missing on disk');
  if (req.query.download) {
    const project = await prisma.project.findUnique({ where: { id: a.projectId } });
    const base = (project?.name ?? 'reel').replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'reel';
    const ext = file.split('.').pop();
    res.attachment(`${base}.${ext}`);
  }
  res.type(a.mime);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(file);
});

const peaksCache = new Map<string, number[]>();

mediaRouter.get('/:assetId/waveform', async (req, res) => {
  const a = await prisma.asset.findUnique({ where: { id: req.params.assetId } });
  if (!a) throw notFound('Media not found');
  const buckets = Math.min(2000, Math.max(50, Number(req.query.buckets ?? 600)));
  const key = `${a.id}:${buckets}`;
  if (!peaksCache.has(key)) peaksCache.set(key, await waveformPeaks(absPath(a.path), buckets));
  res.json({ peaks: peaksCache.get(key), duration: a.duration });
});
