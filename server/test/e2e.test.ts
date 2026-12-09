/**
 * End-to-end acceptance test through the HTTP API, with real FFmpeg and offline test generators.
 * Covers: project → script → scenes → images → voiceover → speed change → alignment →
 * timeline → MP4 export (verified with ffprobe) → free-only blocking → project ZIP round trip.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { probe } from '../src/lib/ffmpeg.js';
import { absPath } from '../src/lib/storage.js';
import { setSecret, updateSettings } from '../src/services/settings.js';
import { updateProviderConfig } from '../src/providers/registry.js';

const app = createApp();
const SCRIPT = `क्या आप जानते हैं कि 1991 में भारत के पास सिर्फ 15 दिन का विदेशी मुद्रा भंडार बचा था?
सरकार ने 47 टन सोना गिरवी रखा। लेकिन इसी संकट ने भारत की अर्थव्यवस्था को बदल दिया।
And that is how reforms began. Follow for more stories like this.`;

async function waitJob(id: string) {
  for (let i = 0; i < 600; i++) {
    const j = await prisma.job.findUnique({ where: { id } });
    if (j && ['done', 'error', 'waiting', 'cancelled'].includes(j.status)) return j;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('job timeout');
}

async function lastJob(projectId: string, type: string) {
  const j = await prisma.job.findFirst({ where: { projectId, type }, orderBy: { createdAt: 'desc' } });
  return waitJob(j!.id);
}

let pid = '';

describe('acceptance: script to MP4', () => {
  beforeAll(async () => {
    await updateSettings({ testMode: true, freeOnly: true, offlineMode: false });
  });

  it('creates a project and splits the script into scenes without changing a word', async () => {
    const r = await request(app).post('/api/projects').send({ name: 'E2E', script: SCRIPT });
    expect(r.status).toBe(201);
    pid = r.body.project.id;
    const a = await request(app).post(`/api/projects/${pid}/analyze`).send({});
    expect(a.status).toBe(202);
    const j = await waitJob(a.body.job.id);
    expect(j.status).toBe('done');
    const scenes = await prisma.scene.findMany({ where: { projectId: pid }, orderBy: { order: 'asc' } });
    expect(scenes.length).toBeGreaterThanOrEqual(3);
    expect(scenes.map((s) => s.dialogue).join(' ').replace(/\s+/g, ' ')).toBe(SCRIPT.replace(/\s+/g, ' '));
  });

  it('refuses batch images before the storyboard is approved, then generates one image per scene', async () => {
    const early = await request(app).post(`/api/projects/${pid}/images`).send({});
    expect(early.status).toBe(409);
    await request(app).post(`/api/projects/${pid}/stages/scenes`).send({ status: 'approved' });
    const r = await request(app).post(`/api/projects/${pid}/images`).send({});
    expect(r.status).toBe(202);
    expect((await waitJob(r.body.job.id)).status).toBe('done');
    const scenes = await prisma.scene.findMany({ where: { projectId: pid } });
    expect(scenes.every((s) => s.imageAssetId)).toBe(true);
    expect(new Set(scenes.map((s) => s.imageAssetId)).size).toBe(scenes.length);
  });

  it('attaches an uploaded video clip to a scene', async () => {
    const clip = path.join(os.tmpdir(), `e2e-clip-${process.pid}.mp4`);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=30:d=2', '-pix_fmt', 'yuv420p', clip]);
    const s = await prisma.scene.findFirst({ where: { projectId: pid, order: 1 } });
    const r = await request(app).post(`/api/projects/${pid}/uploads`).field('kind', 'upload_video').field('sceneId', s!.id).attach('file', clip);
    expect(r.status).toBe(201);
    const after = await prisma.scene.findUnique({ where: { id: s!.id } });
    expect(after!.mediaType).toBe('video');
    expect(after!.videoAssetId).toBe(r.body.asset.id);
  });

  let narration = 0;
  it('generates the full voiceover and times every scene from it', async () => {
    const r = await request(app).post(`/api/projects/${pid}/voice/full`).send({});
    expect(r.status).toBe(202);
    expect((await waitJob(r.body.job.id)).status).toBe('done');
    const p = await prisma.project.findUniqueOrThrow({ where: { id: pid } });
    const voice = await prisma.asset.findUniqueOrThrow({ where: { id: p.fullVoiceAssetId! } });
    narration = voice.duration!;
    const scenes = await prisma.scene.findMany({ where: { projectId: pid }, orderBy: { order: 'asc' } });
    expect(scenes[0].startTime).toBe(0);
    expect(scenes.at(-1)!.endTime).toBeCloseTo(narration, 2);
    for (let i = 1; i < scenes.length; i++) expect(scenes[i].startTime!).toBeGreaterThan(scenes[i - 1].startTime!);
  });

  it('speed 1.25x shortens the narration and rescales scene timing (no new voice generated)', async () => {
    const voicesBefore = await prisma.usageEntry.count({ where: { capability: 'voice' } });
    const before = await prisma.scene.findMany({ where: { projectId: pid }, orderBy: { order: 'asc' } });
    const r = await request(app).put(`/api/projects/${pid}/voice/settings`).send({ audioProcessing: { speed: 1.25 } });
    expect((await waitJob(r.body.job.id)).status).toBe('done');
    const p = await prisma.project.findUniqueOrThrow({ where: { id: pid } });
    const voice = await prisma.asset.findUniqueOrThrow({ where: { id: p.fullVoiceAssetId! } });
    expect(voice.duration!).toBeCloseTo(narration / 1.25, 0);
    const after = await prisma.scene.findMany({ where: { projectId: pid }, orderBy: { order: 'asc' } });
    expect(after[1].startTime!).toBeCloseTo(before[1].startTime! / 1.25, 1);
    expect(await prisma.usageEntry.count({ where: { capability: 'voice' } })).toBe(voicesBefore);
    narration = voice.duration!;
  });

  it('builds the timeline with captions and exports an MP4 covering the whole narration', async () => {
    const b = await request(app).post(`/api/projects/${pid}/timeline/build`).send({});
    expect(b.status).toBe(200);
    const kinds = new Set(b.body.timeline.clips.map((c: any) => c.trackId));
    for (const k of ['video', 'voice', 'caption']) expect(kinds.has(k)).toBe(true);
    // Shorten the last picture on purpose: export must still keep the full narration
    const tl = b.body.timeline;
    const vis = tl.clips.filter((c: any) => c.trackId === 'video').sort((x: any, y: any) => x.start - y.start);
    vis.at(-1).duration = 0.5;
    const save = await request(app).put(`/api/projects/${pid}/timeline`).send({ timeline: tl });
    expect(save.status).toBe(200);
    expect(save.body.extended).toBeGreaterThan(0);

    const r = await request(app).post(`/api/projects/${pid}/render`).send({ resolution: '720p', fps: 30 });
    expect(r.status).toBe(202);
    const j = await waitJob(r.body.job.id);
    expect(j.error).toBeNull();
    const asset = await prisma.asset.findFirstOrThrow({ where: { projectId: pid, kind: 'render' } });
    const info = await probe(absPath(asset.path));
    expect(info.hasVideo && info.hasAudio).toBe(true);
    expect(info.width).toBe(720);
    expect(info.height).toBe(1280);
    expect(info.duration + 0.1).toBeGreaterThanOrEqual(narration);
  });

  it('Free-only mode blocks a paid provider even when its key is saved', async () => {
    await setSecret('openai', 'sk-test-0000000000000000000000');
    await updateProviderConfig('openai', { enabled: true });
    const s = await prisma.scene.findFirstOrThrow({ where: { projectId: pid } });
    const r = await request(app).post(`/api/projects/${pid}/scenes/${s.id}/image`).send({ provider: 'openai', approval: { provider: 'openai', maxUsd: 10 } });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('free_only_blocked');
  });

  it('exports the project as ZIP and imports it back as a separate, complete project', async () => {
    const zip = path.join(os.tmpdir(), `e2e-${process.pid}.zip`);
    const res = await request(app).get(`/api/projects/${pid}/export.zip`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    fs.writeFileSync(zip, res.body);
    const imp = await request(app).post('/api/import').attach('file', zip);
    expect(imp.status).toBe(201);
    const nid = imp.body.imported[0];
    expect(nid).not.toBe(pid);
    const [a, b] = await Promise.all([prisma.scene.count({ where: { projectId: pid } }), prisma.scene.count({ where: { projectId: nid } })]);
    expect(b).toBe(a);
    const p = await prisma.project.findUniqueOrThrow({ where: { id: nid } });
    const clips = JSON.parse(p.timeline).clips as any[];
    const ids = new Set((await prisma.asset.findMany({ where: { projectId: nid } })).map((x) => x.id));
    expect(clips.filter((c) => c.assetId).every((c) => ids.has(c.assetId))).toBe(true);
  });

  it('never returns API keys to the browser', async () => {
    const r = await request(app).get('/api/providers');
    expect(JSON.stringify(r.body)).not.toContain('sk-test-0000000000000000000000');
  });
});
