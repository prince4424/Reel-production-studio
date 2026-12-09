import { prisma, parseJson } from '../db.js';
import { AppError } from '../lib/errors.js';
import { registerJob, type JobContext } from './jobs.js';
import { DEFAULT_OPTIONS, STAGES, setStage, type ProjectOptions, type Stage, type StageState } from './projects.js';
import { aiAnalysis, saveScenes } from './analysis.js';
import { generateSceneImage } from './visuals.js';
import { getSettings } from './settings.js';
import { buildTimeline } from './timeline.js';
import { renderProject } from './render.js';
import { processFull, processScenes } from './voice.js';
import { enqueue } from './jobs.js';

/**
 * One-click: script → scenes → voice → images → timing → timeline → MP4.
 * It only ever uses free providers (no approvals are passed), pauses at the storyboard plan unless the
 * project allows auto-approval, and stops with a clear next step if anything needs the user.
 */
async function runPipeline(ctx: JobContext) {
  const projectId = ctx.projectId!;
  const from: Stage = STAGES.includes(ctx.input.from) ? ctx.input.from : 'script';
  const after = (s: Stage) => STAGES.indexOf(s) >= STAGES.indexOf(from);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(project.options, {}) };
  const stages = () => prisma.project.findUniqueOrThrow({ where: { id: projectId } }).then((p) => parseJson<Record<string, StageState>>(p.stages, {}));
  const settings = await getSettings();
  if (!project.script.trim()) throw new AppError(422, 'Paste a script first.');

  // 1. Scenes
  let scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  const st = await stages();
  if (!scenes.length || (after('analyze') && st.analyze?.status !== 'done' && st.analyze?.status !== 'approved')) {
    await ctx.progress(0.05, 'Analysing script');
    const r = await aiAnalysis(project.script, { wordsPerSecond: settings.wordsPerSecond, style: options.visualStyle, projectId, signal: ctx.signal });
    await saveScenes(projectId, r);
    scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  }
  await setStage(projectId, 'script', 'approved');
  await setStage(projectId, 'analyze', 'approved');

  // 2. Storyboard gate: images are not generated before the plan is reviewed (unless opted out)
  if ((await stages()).scenes?.status !== 'approved') {
    if (!options.autoApproveStoryboard) {
      return { __status: 'waiting', __message: 'Paused: review the scenes and image prompts, approve them, then tap Auto-continue.', waitingFor: 'scenes' };
    }
    await setStage(projectId, 'scenes', 'approved');
  }

  // 3. Voice (free providers only)
  const p2 = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const needsVoice = p2.voiceMode === 'scene' ? scenes.some((s) => !s.audioAssetId || s.audioStatus === 'stale') : !p2.fullVoiceAssetId || (await stages()).voice?.status === 'pending';
  if (needsVoice) {
    await ctx.progress(0.2, 'Generating voiceover');
    const job = await enqueue(p2.voiceMode === 'scene' ? 'voice_scenes' : 'voice_full', projectId, {});
    await waitForJob(job.id, ctx);
  } else if (scenes.some((s) => s.startTime == null)) {
    if (p2.voiceMode === 'scene') await processScenes(projectId);
    else await processFull(projectId, { signal: ctx.signal });
  }
  await setStage(projectId, 'voice', 'approved');

  // 4. Images for scenes without a picture
  scenes = await prisma.scene.findMany({ where: { projectId }, orderBy: { order: 'asc' } });
  const missing = scenes.filter((s) => !s.imageAssetId && !(s.mediaType === 'video' && s.videoAssetId));
  let i = 0;
  for (const s of missing) {
    if (ctx.signal.aborted) return {};
    await ctx.progress(0.35 + (0.3 * i) / missing.length, `Image ${i + 1} of ${missing.length}`);
    await generateSceneImage(projectId, s.id, { signal: ctx.signal });
    i++;
  }
  await setStage(projectId, 'images', 'approved');
  await setStage(projectId, 'align', 'approved');
  await setStage(projectId, 'storyboard', 'approved');

  // 5. Timeline (rebuild if never built or inputs changed)
  const p3 = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  if (!parseJson<any>(p3.timeline, {}).clips?.length || (await stages()).timeline?.status === 'pending' || missing.length || needsVoice) {
    await ctx.progress(0.68, 'Building timeline');
    await buildTimeline(projectId);
  }
  await setStage(projectId, 'timeline', 'approved');

  // 6. Render
  await ctx.progress(0.7, 'Rendering MP4');
  const { asset } = await renderProject(projectId, { resolution: '1080p', fps: 30 }, (f, m) => ctx.progress(0.7 + f * 0.3, m), ctx.signal);
  await setStage(projectId, 'preview', 'approved');
  await setStage(projectId, 'export', 'approved');
  return { assetId: asset.id, __message: `Reel ready: ${asset.duration?.toFixed(1)} s MP4` };
}

async function waitForJob(jobId: string, ctx: JobContext) {
  for (;;) {
    if (ctx.signal.aborted) throw new AppError(499, 'Cancelled');
    const j = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    if (j.status === 'done') return j;
    if (j.status === 'error' || j.status === 'cancelled') throw new AppError(422, `${j.error ?? 'Step failed'} Open that step to fix it, then tap Auto-continue.`);
    await new Promise((r) => setTimeout(r, 700));
  }
}

registerJob('pipeline', runPipeline);
