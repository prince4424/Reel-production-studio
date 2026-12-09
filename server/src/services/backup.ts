import fs from 'node:fs';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import type { Writable } from 'node:stream';
import { prisma } from '../db.js';
import { id } from '../lib/crypto.js';
import { AppError, badRequest } from '../lib/errors.js';
import { absPath, projectDir, relPath, removeQuietly, tmpDir } from '../lib/storage.js';
import { getJsonSetting, getSettings, setJsonSetting, updateSettings } from './settings.js';

export const PROJECT_FORMAT = 'reel-production-studio/project';
export const FORMAT_VERSION = 1;
const SKIP_KINDS = new Set(['preview', 'render_preview', 'voice_sample']);

async function projectManifest(projectId: string, includeRenders: boolean) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw badRequest('Project not found');
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  const versions = await prisma.projectVersion.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  const assets = (await prisma.asset.findMany({ where: { projectId } })).filter((a) => !SKIP_KINDS.has(a.kind) && (includeRenders || a.kind !== 'render'));
  const files: { asset: string; abs: string; zipPath: string }[] = [];
  const assetRows = assets
    .filter((a) => fs.existsSync(absPath(a.path)))
    .map((a) => {
      const zipPath = `media/${a.id}${path.extname(a.path)}`;
      files.push({ asset: a.id, abs: absPath(a.path), zipPath });
      return { ...a, path: undefined, file: zipPath };
    });
  return {
    manifest: { format: PROJECT_FORMAT, version: FORMAT_VERSION, exportedAt: new Date().toISOString(), project, scenes, assets: assetRows, versions },
    files,
  };
}

/** Streams one project as ZIP: reel-project.json + media/. */
export async function exportProjectZip(projectId: string, out: Writable, includeRenders = false) {
  const { manifest, files } = await projectManifest(projectId, includeRenders);
  const zip = new ZipArchive({ zlib: { level: 1 } });
  zip.pipe(out);
  zip.append(JSON.stringify(manifest, null, 2), { name: 'reel-project.json' });
  for (const f of files) zip.file(f.abs, ({ name: f.zipPath, store: /\.(mp4|mp3|png|jpg|jpeg|webp|m4a)$/i.test(f.abs) } as any));
  await zip.finalize();
}

/** Streams every project plus non-secret settings. API keys are never included. */
export async function exportAllZip(out: Writable, includeRenders = false) {
  const zip = new ZipArchive({ zlib: { level: 1 } });
  zip.pipe(out);
  const projects = await prisma.project.findMany({ select: { id: true } });
  for (const p of projects) {
    const { manifest, files } = await projectManifest(p.id, includeRenders);
    zip.append(JSON.stringify(manifest, null, 2), { name: `projects/${p.id}/reel-project.json` });
    for (const f of files) zip.file(f.abs, ({ name: `projects/${p.id}/${f.zipPath}`, store: /\.(mp4|mp3|png|jpg|jpeg|webp|m4a)$/i.test(f.abs) } as any));
  }
  zip.append(
    JSON.stringify({ format: 'reel-production-studio/settings', version: 1, settings: await getSettings(), providers: await getJsonSetting('providers', {}), note: 'API keys are not included in backups.' }, null, 2),
    { name: 'settings.json' },
  );
  await zip.finalize();
}

function unzip(file: string, dest: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const names: string[] = [];
    yauzl.open(file, { lazyEntries: true }, (err, zf) => {
      if (err || !zf) return reject(badRequest('Not a valid ZIP file'));
      zf.readEntry();
      zf.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName.replace(/\\/g, '/');
        const target = path.resolve(dest, name);
        if (!target.startsWith(dest + path.sep) || name.includes('..')) return reject(badRequest('Unsafe path in ZIP'));
        if (name.endsWith('/')) {
          fs.mkdirSync(target, { recursive: true });
          return zf.readEntry();
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        zf.openReadStream(entry, (e, rs) => {
          if (e || !rs) return reject(e);
          const ws = fs.createWriteStream(target);
          rs.pipe(ws);
          ws.on('finish', () => {
            names.push(name);
            zf.readEntry();
          });
          ws.on('error', reject);
        });
      });
      zf.on('end', () => resolve(names));
      zf.on('error', reject);
    });
  });
}

/** Imports one extracted project folder as a NEW project (all ids remapped). */
async function importFolder(folder: string, nameSuffix = '') {
  const manifestFile = path.join(folder, 'reel-project.json');
  if (!fs.existsSync(manifestFile)) throw badRequest('reel-project.json missing');
  let text = fs.readFileSync(manifestFile, 'utf8');
  const raw = JSON.parse(text);
  if (raw.format !== PROJECT_FORMAT) throw badRequest('This ZIP is not a Reel Production Studio project');
  if (raw.version > FORMAT_VERSION) throw badRequest('This project was made by a newer version of the app');
  // Remap every id: ids are unique random tokens, so a text replace is exact and covers JSON-in-JSON fields.
  const ids = [raw.project.id, ...raw.scenes.map((s: any) => s.id), ...raw.assets.map((a: any) => a.id), ...raw.versions.map((v: any) => v.id)];
  const map = new Map<string, string>();
  for (const old of ids) map.set(old, id(old.slice(0, 4)));
  for (const [o, n] of map) text = text.split(o).join(n);
  const m = JSON.parse(text);
  const pid = m.project.id;
  const dates = (r: any) => ({ ...r, createdAt: new Date(r.createdAt), ...(r.updatedAt ? { updatedAt: new Date(r.updatedAt) } : {}) });
  const dir = projectDir(pid, 'imported');
  const assetData = m.assets.map((a: any) => {
    const src = path.join(folder, raw.assets.find((x: any) => map.get(x.id) === a.id).file);
    if (!fs.existsSync(src)) throw badRequest(`Missing media file ${path.basename(src)}`);
    const dest = path.join(dir, `${a.id}${path.extname(src)}`);
    fs.copyFileSync(src, dest);
    const { file: _f, ...rest } = a;
    return dates({ ...rest, projectId: pid, path: relPath(dest) });
  });
  await prisma.$transaction([
    prisma.project.create({ data: dates({ ...m.project, name: `${m.project.name}${nameSuffix}` }) }),
    ...m.scenes.map((s: any) => prisma.scene.create({ data: dates({ ...s, projectId: pid }) })),
    ...assetData.map((a: any) => prisma.asset.create({ data: a })),
    ...m.versions.map((v: any) => prisma.projectVersion.create({ data: dates({ ...v, projectId: pid }) })),
  ]);
  return pid;
}

export async function importZip(zipFile: string, opts: { restoreSettings?: boolean } = {}) {
  const dest = tmpDir(`import-${id()}`);
  try {
    const names = await unzip(zipFile, dest);
    const imported: string[] = [];
    if (names.includes('reel-project.json')) {
      imported.push(await importFolder(dest, ' (imported)'));
    } else {
      const folders = [...new Set(names.filter((n) => /^projects\/[^/]+\/reel-project\.json$/.test(n)).map((n) => n.split('/')[1]))];
      if (!folders.length) throw badRequest('No projects found in this ZIP');
      for (const f of folders) imported.push(await importFolder(path.join(dest, 'projects', f), ' (restored)'));
      if (opts.restoreSettings && fs.existsSync(path.join(dest, 'settings.json'))) {
        const s = JSON.parse(fs.readFileSync(path.join(dest, 'settings.json'), 'utf8'));
        if (s.settings) await updateSettings(s.settings);
        if (s.providers) await setJsonSetting('providers', s.providers);
      }
    }
    return imported;
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(422, `Import failed: ${(e as Error).message}`);
  } finally {
    removeQuietly(dest);
  }
}
