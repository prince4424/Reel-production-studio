import path from 'node:path';
import fs from 'node:fs';
import { config } from '../config.js';
import { badRequest } from './errors.js';

/** All media lives under DATA_DIR/projects/<projectId>/... ; DB stores paths relative to DATA_DIR. */
export function projectDir(projectId: string, sub = '') {
  const dir = path.join(config.dataDir, 'projects', projectId, sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function absPath(relative: string) {
  const abs = path.resolve(config.dataDir, relative);
  if (!abs.startsWith(config.dataDir + path.sep)) throw badRequest('Invalid path');
  return abs;
}

export function relPath(abs: string) {
  return path.relative(config.dataDir, abs);
}

export function tmpDir(name: string) {
  const dir = path.join(config.dataDir, 'tmp', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function removeQuietly(p: string) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
