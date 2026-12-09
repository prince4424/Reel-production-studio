import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const serverRoot = path.resolve(import.meta.dirname, '..');

export const config = {
  port: Number(process.env.PORT ?? 8080),
  /** 127.0.0.1 by default (this computer only). Set HOST=0.0.0.0 to serve a network; that requires APP_PASSWORD. */
  host: process.env.HOST ?? '127.0.0.1',
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(serverRoot, 'data')),
  appPassword: process.env.APP_PASSWORD ?? '',
  serverRoot,
  assetsDir: path.join(serverRoot, 'assets'),
  fontsDir: path.join(serverRoot, 'assets', 'fonts'),
  webDist: path.resolve(serverRoot, '..', 'web', 'dist'),
  migrationsDir: path.join(serverRoot, 'prisma', 'migrations'),
  ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg',
  ffprobePath: process.env.FFPROBE_PATH ?? 'ffprobe',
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
