import type { Express } from 'express';
import { scenesRouter } from './scenes.js';
import { providersRouter } from './settings.js';
import '../services/analysis.js'; // registers the analyze job

/** Feature routes (analysis, providers, voice, images, video, alignment, timeline, render, backup). */
export function registerFeatureRoutes(app: Express) {
  app.use('/api/providers', providersRouter);
  app.use('/api/projects/:id', scenesRouter);
}
