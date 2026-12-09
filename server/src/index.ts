import { config } from './config.js';
import { createApp } from './app.js';
import { recoverJobs } from './services/jobs.js';
import { log } from './lib/logger.js';
import { ffmpegAvailable } from './lib/ffmpeg.js';

await recoverJobs();
const ff = ffmpegAvailable();
if (!ff.ffmpeg || !ff.ffprobe) log.warn('FFmpeg/FFprobe not found: audio processing and rendering will fail.');

createApp().listen(config.port, '0.0.0.0', () => {
  log.info(`Reel Production Studio on http://localhost:${config.port} (data: ${config.dataDir})`);
  if (!config.appPassword) log.warn('APP_PASSWORD is not set: anyone who can reach this URL can use the app.');
});
