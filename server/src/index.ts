import { config } from './config.js';
import { createApp } from './app.js';
import { recoverJobs } from './services/jobs.js';
import { log } from './lib/logger.js';
import { ffmpegAvailable } from './lib/ffmpeg.js';

const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(config.host);
if (!isLocal && !config.appPassword && process.env.ALLOW_NO_PASSWORD !== '1') {
  log.error(`Refusing to listen on ${config.host} without APP_PASSWORD. Set APP_PASSWORD (recommended) or HOST=127.0.0.1.`);
  process.exit(1);
}

await recoverJobs();
const ff = ffmpegAvailable();
if (!ff.ffmpeg || !ff.ffprobe) log.warn('FFmpeg/FFprobe not found: audio processing and rendering will fail.');

createApp().listen(config.port, config.host, () => {
  log.info(`Reel Production Studio on http://localhost:${config.port} (data: ${config.dataDir})`);
  if (!config.appPassword && !isLocal) log.warn('APP_PASSWORD is not set: anyone who can reach this URL can use the app.');
});
