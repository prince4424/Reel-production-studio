import { prisma } from '../db.js';
import { id } from '../lib/crypto.js';
import { notFound } from '../lib/errors.js';

const KEEP = 40;
const SCENE_FIELDS = [
  'order', 'section', 'title', 'dialogue', 'visualDescription', 'imagePrompt', 'videoPrompt', 'negativePrompt', 'camera', 'motion',
  'lighting', 'location', 'mood', 'transition', 'onScreenText', 'estDuration', 'imageStatus', 'imageAssetId', 'audioStatus',
  'audioAssetId', 'startTime', 'endTime', 'alignSource', 'mediaType', 'videoAssetId', 'videoStatus',
] as const;

/** Stores the editable state of a project (script, settings, scenes, timeline). Media files are referenced, not copied. */
export async function snapshot(projectId: string, label: string) {
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  if (!p) return null;
  const scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  if (!scenes.length && !p.script.trim()) return null;
  const data = {
    project: {
      name: p.name, script: p.script, aspect: p.aspect, analysis: p.analysis, voiceMode: p.voiceMode, voiceSettings: p.voiceSettings,
      audioProcessing: p.audioProcessing, fullVoiceAssetId: p.fullVoiceAssetId, timeline: p.timeline, options: p.options, stages: p.stages,
    },
    scenes: scenes.map((s) => ({ id: s.id, ...Object.fromEntries(SCENE_FIELDS.map((f) => [f, (s as any)[f]])) })),
  };
  const v = await prisma.projectVersion.create({ data: { id: id('ver_'), projectId, label, data: JSON.stringify(data) } });
  const old = await prisma.projectVersion.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, skip: KEEP, select: { id: true } });
  if (old.length) await prisma.projectVersion.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  return v;
}

export async function listVersions(projectId: string) {
  const rows = await prisma.projectVersion.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { id: true, label: true, createdAt: true } });
  return rows;
}

export async function restoreVersion(projectId: string, versionId: string) {
  const v = await prisma.projectVersion.findFirst({ where: { id: versionId, projectId } });
  if (!v) throw notFound('Version not found');
  await snapshot(projectId, 'Before restoring an older version');
  const data = JSON.parse(v.data);
  const assets = new Set((await prisma.asset.findMany({ where: { projectId }, select: { id: true } })).map((a) => a.id));
  const keepAsset = (x: string | null) => (x && assets.has(x) ? x : null);
  await prisma.$transaction([
    prisma.project.update({ where: { id: projectId }, data: { ...data.project, fullVoiceAssetId: keepAsset(data.project.fullVoiceAssetId) } }),
    prisma.scene.deleteMany({ where: { projectId } }),
    ...data.scenes.map((s: any) =>
      prisma.scene.create({
        data: { ...s, projectId, imageAssetId: keepAsset(s.imageAssetId), audioAssetId: keepAsset(s.audioAssetId), videoAssetId: keepAsset(s.videoAssetId) },
      }),
    ),
  ]);
}
