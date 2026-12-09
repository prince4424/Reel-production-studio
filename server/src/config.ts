import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const serverRoot = path.resolve(import.meta.dirname, '..');

export const config = {
  port: Number(process.env.PORT ?? 8080),
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(serverRoot, 'data')),
  appPassword: process.env.APP_PASSWORD ?? '',
  serverRoot,
  assetsDir: path.join(serverRoot, 'assets'),
  fontsDir: path.join(serverRoot, 'assets', 'fonts'),
  webDist: path.resolve(serverRoot, '..', 'web', 'dist'),
  migrationsDir: path.join(serverRoot, 'prisma', 'migrations'),
  ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg',
  ffprobePath: process.env.FFPROBE_PATH ?? 'ffprobe',
  env: {
    openaiKey: process.env.OPENAI_API_KEY ?? '',
    elevenKey: process.env.ELEVENLABS_API_KEY ?? '',
    openaiTextModel: process.env.OPENAI_TEXT_MODEL ?? '',
    openaiImageModel: process.env.OPENAI_IMAGE_MODEL ?? '',
    elevenModel: process.env.ELEVENLABS_MODEL ?? '',
  },
};

fs.mkdirSync(config.dataDir, { recursive: true });

/** Secret for key encryption + cookie signing. Generated once and kept in DATA_DIR. */
function loadSecret(): string {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  const file = path.join(config.dataDir, '.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const appSecret = loadSecret();
