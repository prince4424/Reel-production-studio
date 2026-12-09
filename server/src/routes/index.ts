import type { Express } from 'express';
import { scenesRouter } from './scenes.js';
import { providersRouter } from './settings.js';
import { visualsRouter } from './visuals.js';
import { voiceRouter } from './voice.js';
import { timelineRouter } from './timeline.js';
import { backupRouter } from './backup.js';
import { pipelineRouter } from './pipeline.js';
import '../services/analysis.js'; // registers jobs
import '../services/visuals.js';
import '../services/voice.js';
import '../services/pipeline.js';

/** Feature routes (analysis, providers, voice, images, video, alignment, timeline, render, backup). */
export function registerFeatureRoutes(app: Express) {
  app.use('/api/providers', providersRouter);
  app.use('/api/projects/:id', scenesRouter);
  app.use('/api/projects/:id', visualsRouter);
  app.use('/api/projects/:id', voiceRouter);
  app.use('/api/projects/:id', timelineRouter);
  app.use('/api/projects/:id', pipelineRouter);
  app.use('/api', backupRouter);
}
