import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { prisma } from './db.js';
import { AppError } from './lib/errors.js';
import { log, redact } from './lib/logger.js';
import { ffmpegAvailable } from './lib/ffmpeg.js';
import { authRouter, requireAuth } from './routes/auth.js';
import { settingsRouter } from './routes/settings.js';
import { projectsRouter } from './routes/projects.js';
import { mediaRouter } from './routes/media.js';
import { serializeAsset } from './services/projects.js';
import { registerFeatureRoutes } from './routes/index.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ...ffmpegAvailable(), passwordProtected: !!config.appPassword });
  });
  app.use('/api/auth', authRouter);
  app.use('/api', requireAuth);
  app.use('/api/settings', settingsRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/media', mediaRouter);
  registerFeatureRoutes(app);

  app.get('/api/exports', async (_req, res) => {
    const renders = await prisma.asset.findMany({ where: { kind: 'render' }, orderBy: { createdAt: 'desc' }, take: 100 });
    const projects = await prisma.project.findMany({ select: { id: true, name: true } });
    res.json({
      exports: renders.map((r) => ({
        ...serializeAsset(r),
        projectId: r.projectId,
        projectName: projects.find((p) => p.id === r.projectId)?.name ?? '',
      })),
    });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API route' });
  });

  // Serve the built web app (single deployable).
  if (fs.existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
  } else {
    app.get('/', (_req, res) =>
      res.type('text').send('API is running. Build the web app with `npm run build` to serve the UI from here.'),
    );
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: redact(err.message), code: err.code, details: err.details });
    }
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large (max 500 MB)' });
    log.error('Unhandled error:', err?.stack ?? err);
    res.status(500).json({ error: redact(err?.message ?? 'Internal error'), code: 'internal' });
  });

  return app;
}
