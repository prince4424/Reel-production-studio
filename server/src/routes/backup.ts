import { Router } from 'express';
import multer from 'multer';
import { getProjectOr404 } from '../services/projects.js';
import { exportAllZip, exportProjectZip, importZip } from '../services/backup.js';
import { badRequest } from '../lib/errors.js';
import { removeQuietly, tmpDir } from '../lib/storage.js';
import { log } from '../lib/logger.js';

export const backupRouter = Router();
const upload = multer({ dest: tmpDir('uploads'), limits: { fileSize: 4 * 1024 * 1024 * 1024 } });

const safeName = (n: string) => n.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'project';

backupRouter.get('/projects/:id/export.zip', async (req, res) => {
  const p = await getProjectOr404(req.params.id);
  res.attachment(`${safeName(p.name)}.zip`);
  await exportProjectZip(p.id, res, req.query.renders === '1').catch((e) => {
    log.error('Project export failed', e);
    res.destroy(e);
  });
});

backupRouter.get('/backup.zip', async (req, res) => {
  res.attachment(`reel-studio-backup-${new Date().toISOString().slice(0, 10)}.zip`);
  await exportAllZip(res, req.query.renders === '1').catch((e) => {
    log.error('Backup failed', e);
    res.destroy(e);
  });
});

/** Imports a project ZIP or restores a full backup ZIP (always as new projects; nothing is overwritten). */
backupRouter.post('/import', upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Choose a .zip file');
  try {
    const ids = await importZip(req.file.path, { restoreSettings: req.body?.restoreSettings === 'true' });
    res.status(201).json({ imported: ids });
  } finally {
    removeQuietly(req.file.path);
  }
});
