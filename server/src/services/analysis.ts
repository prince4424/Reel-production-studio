import { prisma, parseJson } from '../db.js';
import { id } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { splitSentences, splitLongUnits, wordCount, hasDevanagari, type TextUnit } from '../lib/text.js';
import { route, type PaidApproval } from '../providers/router.js';
import { getSettings } from './settings.js';
import { DEFAULT_OPTIONS, setStage, type ProjectOptions } from './projects.js';
import { snapshot } from './versions.js';
import { registerJob } from './jobs.js';

export const SECTIONS = ['hook', 'intro', 'main', 'fact', 'transition', 'emotional', 'ending', 'cta'] as const;
export const MOTIONS = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'shake', 'none'] as const;
export const TRANSITIONS = ['fade', 'fadeblack', 'dissolve', 'slideleft', 'slideup', 'circleopen', 'zoomin', 'none'] as const;

export interface SceneDraft {
  section: string;
  title: string;
  dialogue: string;
  visualDescription: string;
  imagePrompt: string;
  videoPrompt: string;
  negativePrompt: string;
  camera: string;
  motion: string;
  lighting: string;
  location: string;
  mood: string;
  transition: string;
  onScreenText: string;
  estDuration: number;
}

export interface AnalysisResult {
  title: string;
  styleBible: string;
  summary: string;
  provider: string;
  model: string;
  scenes: SceneDraft[];
}

const DEFAULT_NEGATIVE = 'text, letters, captions, watermark, logo, signature, blurry, low quality, distorted hands, extra fingers, deformed faces, cartoon';

// ---------------------------------------------------------------------------
// Units + coverage: dialogue is always sliced from the original script.
// ---------------------------------------------------------------------------

export function scriptUnits(script: string): TextUnit[] {
  return splitLongUnits(splitSentences(script));
}

/** Given sorted first-unit indexes of each scene, returns verbatim dialogue per scene covering every unit. */
export function dialoguesFromStarts(script: string, units: TextUnit[], starts: number[]): string[] {
  const clean = [...new Set(starts.filter((s) => s >= 0 && s < units.length))].sort((a, b) => a - b);
  if (clean[0] !== 0) clean.unshift(0);
  return clean.map((s, i) => {
    const endUnit = (clean[i + 1] ?? units.length) - 1;
    return script.slice(units[s].start, units[endUnit].end).trim();
  });
}

// ---------------------------------------------------------------------------
// Rule-based analyzer (offline)
// ---------------------------------------------------------------------------

const CTA_RE = /\b(follow|subscribe|like|comment|share|save|link in bio|dm|turn on notifications)\b|follow karo|share karo|comment karo|फॉलो|शेयर|कमेंट|सब्सक्राइब/i;
const TRANSITION_RE = /^(but|however|then|meanwhile|so|now|lekin|par|phir|toh|ab|लेकिन|पर|फिर|तो|अब)\b/i;
const EMOTION_RE = /!|\b(shock|shocking|sad|tragic|heartbreaking|incredible|unbelievable|scary|afraid|cried|dard|dukh|dar|हैरान|दर्द|दुख|डर)\b/i;
const FACT_RE = /\d|%|₹|\$|\b(crore|lakh|million|billion|percent|year|saal|करोड़|लाख|साल)\b/i;

export function ruleBasedAnalysis(script: string, opts: { wordsPerSecond: number; style: string }): AnalysisResult {
  const units = scriptUnits(script);
  if (!units.length) throw badRequest('The script is empty.');
  // Group units into scenes of roughly 2.5–6 seconds of narration.
  const starts: number[] = [0];
  let words = 0;
  units.forEach((u, i) => {
    const w = wordCount(u.text);
    const isFirstScene = starts.length === 1;
    const target = isFirstScene ? 7 : 11;
    if (i > 0 && (words >= target || words + w > 20 || TRANSITION_RE.test(u.text) || CTA_RE.test(u.text))) {
      starts.push(i);
      words = 0;
    }
    words += w;
  });
  const dialogues = dialoguesFromStarts(script, units, starts);
  const motions = ['zoom_in', 'pan_left', 'zoom_out', 'pan_right', 'pan_up'];
  const scenes = dialogues.map((d, i): SceneDraft => {
    const last = i === dialogues.length - 1;
    let section = 'main';
    if (i === 0) section = 'hook';
    else if (i === 1 && dialogues.length > 3) section = 'intro';
    else if (last && CTA_RE.test(d)) section = 'cta';
    else if (last || (i === dialogues.length - 2 && CTA_RE.test(dialogues[dialogues.length - 1]))) section = 'ending';
    else if (TRANSITION_RE.test(d)) section = 'transition';
    else if (EMOTION_RE.test(d)) section = 'emotional';
    else if (FACT_RE.test(d)) section = 'fact';
    const mood = { hook: 'intriguing, high tension', emotional: 'emotional, intimate', fact: 'clear, informative', cta: 'warm, inviting', ending: 'reflective' }[section] ?? 'cinematic, engaging';
    const subject = hasDevanagari(d) ? `the moment described in this Hindi narration: "${d}"` : `this moment: "${d}"`;
    return {
      section,
      title: `Scene ${i + 1}`,
      dialogue: d,
      visualDescription: `Show ${subject}`,
      imagePrompt: `${opts.style}. Vertical 9:16 composition. A single realistic cinematic shot illustrating ${subject}. Mood: ${mood}. No text, no letters, no watermark.`,
      videoPrompt: `Vertical 9:16 cinematic shot illustrating ${subject}. Subtle natural motion, slow camera ${section === 'hook' ? 'push-in' : 'drift'}. ${mood}.`,
      negativePrompt: DEFAULT_NEGATIVE,
      camera: section === 'hook' ? 'fast push-in' : section === 'cta' ? 'slow pull-back' : 'slow drift',
      motion: section === 'hook' ? 'zoom_in' : section === 'cta' ? 'zoom_out' : motions[i % motions.length],
      lighting: section === 'emotional' ? 'soft low-key light' : 'natural cinematic light',
      location: '',
      mood,
      transition: i === 0 ? 'none' : section === 'transition' ? 'fadeblack' : 'fade',
      onScreenText: section === 'hook' ? firstWords(d, 5) : '',
      estDuration: round1(wordCount(d) / opts.wordsPerSecond + 0.3),
    };
  });
  return { title: firstWords(units[0].text, 6), styleBible: opts.style, summary: '', provider: 'rules', model: 'rules-v1', scenes };
}

// ---------------------------------------------------------------------------
// AI analyzer: the model only returns scene boundaries (unit indexes) and visuals.
// ---------------------------------------------------------------------------

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'styleBible', 'scenes'],
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    styleBible: { type: 'string', description: 'Recurring characters, wardrobe, locations, era, colour grade and lens look, reused in every prompt.' },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['firstUnit', 'section', 'title', 'visualDescription', 'imagePrompt', 'videoPrompt', 'negativePrompt', 'camera', 'motion', 'lighting', 'location', 'mood', 'transition', 'onScreenText'],
        properties: {
          firstUnit: { type: 'integer' },
          section: { type: 'string', enum: [...SECTIONS] },
          title: { type: 'string' },
          visualDescription: { type: 'string' },
          imagePrompt: { type: 'string' },
          videoPrompt: { type: 'string' },
          negativePrompt: { type: 'string' },
          camera: { type: 'string' },
          motion: { type: 'string', enum: [...MOTIONS] },
          lighting: { type: 'string' },
          location: { type: 'string' },
          mood: { type: 'string' },
          transition: { type: 'string', enum: [...TRANSITIONS] },
          onScreenText: { type: 'string' },
        },
      },
    },
  },
} as const;

function systemPrompt(style: string) {
  return `You are a senior short-form video director planning an Instagram Reel from a narration script.
The script is given as numbered units. Group consecutive units into scenes (usually 2.5–6 seconds of narration each, the hook shorter).
Return each scene's firstUnit index; scenes must be in order, start at unit 0, and together cover every unit. Never rewrite, summarise or drop narration: you only choose boundaries.
Label sections: hook (first scene), intro, main, fact (numbers/evidence), transition, emotional, ending, cta (calls to action).
For every scene write in ENGLISH (even if the script is Hindi or Hinglish):
- visualDescription: what the viewer sees, matching exactly what that scene's narration says.
- imagePrompt: one realistic, premium, cinematic, documentary-quality still for a vertical 9:16 frame. Concrete subject, setting, era, wardrobe, camera angle, lens, lighting and colour grade. Reuse the style bible so characters and locations stay consistent. No text, letters, logos or watermarks in the image.
- videoPrompt: the same shot as a 3–5 second clip: subject motion plus one camera move.
- negativePrompt, camera, motion (Ken Burns move for a still), lighting, location, mood, transition (into this scene; "none" for the first), onScreenText (a short punchy caption only where useful, else empty, in the script's language).
Project visual style: ${style}`;
}

export async function aiAnalysis(
  script: string,
  opts: { wordsPerSecond: number; style: string; provider?: string; approval?: PaidApproval; projectId: string; signal?: AbortSignal },
): Promise<AnalysisResult> {
  const units = scriptUnits(script);
  if (!units.length) throw badRequest('The script is empty.');
  const numbered = units.map((u) => `[${u.index}] ${u.text}`).join('\n');
  const routed = await route<AnalysisResult>({
    capability: 'text',
    projectId: opts.projectId,
    provider: opts.provider,
    approval: opts.approval,
    allowFallback: true,
    estimateInput: { chars: numbered.length + 2500 },
    signal: opts.signal,
    run: async (adapter, ctx) => {
      if (adapter.meta.id === 'rules') return { result: ruleBasedAnalysis(script, opts), model: 'rules-v1' };
      const raw: any = await adapter.generateJson!(
        { system: systemPrompt(opts.style), user: `Script units:\n${numbered}`, schemaName: 'reel_plan', schema: SCHEMA as any },
        ctx,
      );
      return { result: normalizeAi(raw, script, units, opts), model: ctx.config.models.text ?? '' };
    },
  });
  return { ...routed.result, provider: routed.provider, model: routed.model || routed.result.model };
}

function normalizeAi(raw: any, script: string, units: TextUnit[], opts: { wordsPerSecond: number; style: string }): AnalysisResult {
  const list: any[] = Array.isArray(raw?.scenes) ? raw.scenes : [];
  const valid = list
    .filter((s) => Number.isInteger(s?.firstUnit) && s.firstUnit >= 0 && s.firstUnit < units.length)
    .sort((a, b) => a.firstUnit - b.firstUnit)
    .filter((s, i, arr) => i === 0 || s.firstUnit !== arr[i - 1].firstUnit);
  if (!valid.length) throw new Error('The model returned no usable scenes.');
  if (valid[0].firstUnit !== 0) valid[0] = { ...valid[0], firstUnit: 0 };
  const dialogues = dialoguesFromStarts(script, units, valid.map((s) => s.firstUnit));
  const str = (v: unknown, fb = '') => (typeof v === 'string' ? v.trim() : fb);
  const scenes = dialogues.map((d, i): SceneDraft => {
    const s = valid[i] ?? {};
    return {
      section: SECTIONS.includes(s.section) ? s.section : i === 0 ? 'hook' : 'main',
      title: str(s.title, `Scene ${i + 1}`).slice(0, 80),
      dialogue: d,
      visualDescription: str(s.visualDescription),
      imagePrompt: str(s.imagePrompt) || `${opts.style}. Vertical 9:16 cinematic still illustrating: ${d}`,
      videoPrompt: str(s.videoPrompt),
      negativePrompt: str(s.negativePrompt, DEFAULT_NEGATIVE) || DEFAULT_NEGATIVE,
      camera: str(s.camera, 'slow drift'),
      motion: MOTIONS.includes(s.motion) ? s.motion : 'zoom_in',
      lighting: str(s.lighting),
      location: str(s.location),
      mood: str(s.mood),
      transition: i === 0 ? 'none' : TRANSITIONS.includes(s.transition) ? s.transition : 'fade',
      onScreenText: str(s.onScreenText).slice(0, 80),
      estDuration: round1(wordCount(d) / opts.wordsPerSecond + 0.3),
    };
  });
  return { title: str(raw?.title), summary: str(raw?.summary), styleBible: str(raw?.styleBible, opts.style), provider: '', model: '', scenes };
}

// ---------------------------------------------------------------------------
// Persist
// ---------------------------------------------------------------------------

export async function saveScenes(projectId: string, result: AnalysisResult) {
  await snapshot(projectId, 'Before re-analysis');
  await prisma.$transaction([
    prisma.scene.deleteMany({ where: { projectId } }),
    ...result.scenes.map((s, i) =>
      prisma.scene.create({ data: { id: id('scn_'), projectId, order: i, ...s } }),
    ),
  ]);
  const p = await prisma.project.findUnique({ where: { id: projectId } });
  const analysis = { ...parseJson(p?.analysis, {}), title: result.title, summary: result.summary, styleBible: result.styleBible, provider: result.provider, model: result.model, analyzedAt: new Date().toISOString() };
  await prisma.project.update({ where: { id: projectId }, data: { analysis: JSON.stringify(analysis) } });
  await setStage(projectId, 'analyze', 'done');
  await setStage(projectId, 'scenes', 'pending');
}

registerJob('analyze', async (ctx) => {
  const p = await prisma.project.findUnique({ where: { id: ctx.projectId! } });
  if (!p) throw new Error('Project not found');
  if (!p.script.trim()) throw badRequest('The script is empty. Paste it on the Script step first.');
  const settings = await getSettings();
  const options = { ...DEFAULT_OPTIONS, ...parseJson<Partial<ProjectOptions>>(p.options, {}) };
  await ctx.progress(0.1, 'Splitting the script into sentences');
  const result = await aiAnalysis(p.script, {
    wordsPerSecond: settings.wordsPerSecond,
    style: options.visualStyle,
    provider: ctx.input.provider || undefined,
    approval: ctx.input.approval,
    projectId: p.id,
    signal: ctx.signal,
  });
  await ctx.progress(0.9, `Saving ${result.scenes.length} scenes`);
  await saveScenes(p.id, result);
  return { scenes: result.scenes.length, provider: result.provider, model: result.model, __message: `${result.scenes.length} scenes (${result.provider})` };
});

function firstWords(t: string, n: number) {
  return t.split(/\s+/).slice(0, n).join(' ').replace(/[,;:]$/, '');
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
