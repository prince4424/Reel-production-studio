import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { notFound } from '../lib/errors.js';
import type { Project, Scene, Asset, Job } from '../generated/prisma/client.js';

/** Workflow stages in order. Each can be approved (manual mode) or auto-continued. */
export const STAGES = [
  'script',
  'analyze',
  'scenes',
  'voice',
  'images',
  'align',
  'storyboard',
  'timeline',
  'preview',
  'export',
] as const;
export type Stage = (typeof STAGES)[number];

export interface StageState {
  status: 'pending' | 'done' | 'approved';
  at?: string;
}

export interface AudioProcessing {
  speed: number;
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  removeSilence: boolean;
  /** Pauses longer than this (s) are shortened */
  minSilence: number;
  /** Silence kept at each side of a shortened pause (s) */
  keepSilence: number;
  /** Threshold in dB below which audio counts as silence */
  silenceDb: number;
}

export const DEFAULT_PROCESSING: AudioProcessing = {
  speed: 1,
  trimStart: 0,
  trimEnd: 0,
  fadeIn: 0,
  fadeOut: 0,
  removeSilence: false,
  minSilence: 0.6,
  keepSilence: 0.2,
  silenceDb: -40,
};

export interface ProjectOptions {
  /** One-click mode may generate all images without pausing at the storyboard plan. Off by default. */
  autoApproveStoryboard: boolean;
  /** Gap inserted between scene-wise voice clips (s). */
  sceneGap: number;
  captions: boolean;
  captionStyle: 'bold' | 'clean' | 'karaoke';
  captionFont: 'Poppins' | 'Noto Sans Devanagari';
  /** vertical position of captions, 0 = top, 1 = bottom */
  captionPosition: number;
  captionSize: number;
  captionColor: string;
  highlightColor: string;
  visualStyle: string;
}

export const DEFAULT_OPTIONS: ProjectOptions = {
  autoApproveStoryboard: false,
  sceneGap: 0.15,
  captions: true,
  captionStyle: 'bold',
  captionFont: 'Poppins',
  captionPosition: 0.72,
  captionSize: 1,
  captionColor: '#FFFFFF',
  highlightColor: '#F0A63A',
  visualStyle: 'Photorealistic, premium cinematic lighting, shallow depth of field, rich color grade, 35mm film look',
};

export function serializeAsset(a: Asset | null | undefined) {
  if (!a) return null;
  return {
    id: a.id,
    kind: a.kind,
    mime: a.mime,
    duration: a.duration,
    width: a.width,
    height: a.height,
    meta: parseJson<Record<string, any>>(a.meta, {}),
    sceneId: a.sceneId,
    url: `/api/media/${a.id}`,
    createdAt: a.createdAt,
  };
}

export function serializeScene(s: Scene) {
  return { ...s };
}

export function serializeJob(j: Job) {
  return { ...j, input: parseJson(j.input, {}), result: parseJson(j.result, {}) };
}

export function serializeProject(p: Project) {
  return {
    ...p,
    stages: parseJson<Record<string, StageState>>(p.stages, {}),
    analysis: parseJson<Record<string, any>>(p.analysis, {}),
    voiceSettings: parseJson<Record<string, any>>(p.voiceSettings, {}),
    audioProcessing: { ...DEFAULT_PROCESSING, ...parseJson<Partial<AudioProcessing>>(p.audioProcessing, {}) },
    timeline: parseJson<Record<string, any>>(p.timeline, {}),
    options: { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) },
  };
}

export async function getProjectOr404(projectId: string) {
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  if (!p) throw notFound('Project not found');
  return p;
}

export async function getProjectFull(projectId: string) {
  const p = await getProjectOr404(projectId);
  const [scenes, assets, jobs] = await Promise.all([
    prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } }),
    prisma.asset.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } }),
    prisma.job.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 30 }),
  ]);
  return {
    project: serializeProject(p),
    scenes: scenes.map(serializeScene),
    assets: assets.map(serializeAsset),
    jobs: jobs.map(serializeJob),
  };
}

export async function createProject(name: string, script = '', mode = 'manual', aspect = '9:16') {
  const p = await prisma.project.create({
    data: {
      id: id('prj_'),
      name: name.trim() || 'Untitled reel',
      script,
      mode,
      aspect,
      stages: JSON.stringify(script.trim() ? { script: { status: 'done', at: new Date().toISOString() } } : {}),
      options: JSON.stringify(DEFAULT_OPTIONS),
      audioProcessing: JSON.stringify(DEFAULT_PROCESSING),
    },
  });
  return serializeProject(p);
}

export async function setStage(projectId: string, stage: Stage, status: StageState['status']) {
  const p = await getProjectOr404(projectId);
  const stages = parseJson<Record<string, StageState>>(p.stages, {});
  stages[stage] = { status, at: new Date().toISOString() };
  await prisma.project.update({ where: { id: projectId }, data: { stages: JSON.stringify(stages) } });
  return stages;
}

/** Marks a stage and every later stage as pending again (their inputs changed). */
export async function invalidateFrom(projectId: string, stage: Stage) {
  const p = await getProjectOr404(projectId);
  const stages = parseJson<Record<string, StageState>>(p.stages, {});
  const from = STAGES.indexOf(stage);
  for (const s of STAGES.slice(from)) if (stages[s]) stages[s] = { status: 'pending', at: new Date().toISOString() };
  await prisma.project.update({ where: { id: projectId }, data: { stages: JSON.stringify(stages) } });
}

export async function isApproved(projectId: string, stage: Stage) {
  const p = await getProjectOr404(projectId);
  return parseJson<Record<string, StageState>>(p.stages, {})[stage]?.status === 'approved';
}
