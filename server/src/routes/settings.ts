import { Router } from 'express';
import { z } from 'zod';
import { getSettings, updateSettings, secretStatus, setSecret, DEFAULTS } from '../services/settings.js';
import { testOpenAI } from '../services/openai.js';
import { testElevenLabs, listVoices, listModels } from '../services/elevenlabs.js';
import { ffmpegAvailable } from '../lib/ffmpeg.js';
import { badRequest } from '../lib/errors.js';

export const settingsRouter = Router();

settingsRouter.get('/', async (_req, res) => {
  res.json({
    settings: await getSettings(),
    defaults: DEFAULTS,
    keys: { openai: await secretStatus('openaiKey'), elevenlabs: await secretStatus('elevenKey') },
    system: ffmpegAvailable(),
  });
});

const settingsPatch = z
  .object({
    openaiTextModel: z.string().min(1).max(100),
    openaiImageModel: z.string().min(1).max(100),
    imageSize: z.string().regex(/^(auto|\d{3,4}x\d{3,4})$/),
    imageQuality: z.enum(['low', 'medium', 'high', 'auto']),
    elevenModel: z.string().min(1).max(100),
    testMode: z.boolean(),
    wordsPerSecond: z.number().min(1).max(5),
  })
  .partial();

settingsRouter.put('/', async (req, res) => {
  const parsed = settingsPatch.safeParse(req.body);
  if (!parsed.success) throw badRequest('Invalid settings', parsed.error.issues);
  res.json({ settings: await updateSettings(parsed.data) });
});

const keyBody = z.object({ provider: z.enum(['openai', 'elevenlabs']), key: z.string().max(400) });

/** Saves a key (encrypted). The key is validated first; it is never returned to the client. */
settingsRouter.put('/keys', async (req, res) => {
  const parsed = keyBody.safeParse(req.body);
  if (!parsed.success) throw badRequest('Invalid key payload');
  const { provider, key } = parsed.data;
  const name = provider === 'openai' ? 'openaiKey' : 'elevenKey';
  let validation: unknown = null;
  if (key.trim()) {
    validation = provider === 'openai' ? await testOpenAI(key.trim()) : await testElevenLabs(key.trim());
  }
  await setSecret(name, key);
  res.json({ status: await secretStatus(name), validation });
});

settingsRouter.post('/test/:provider', async (req, res) => {
  if (req.params.provider === 'openai') return res.json(await testOpenAI());
  if (req.params.provider === 'elevenlabs') return res.json(await testElevenLabs());
  throw badRequest('Unknown provider');
});

settingsRouter.get('/voices', async (_req, res) => {
  const s = await getSettings();
  if (s.testMode) {
    return res.json({
      voices: [{ id: 'test-voice', name: 'Test tone (offline, not a real voice)', category: 'test', labels: {}, previewUrl: null }],
    });
  }
  res.json({ voices: await listVoices() });
});

settingsRouter.get('/voice-models', async (_req, res) => {
  const s = await getSettings();
  if (s.testMode) return res.json({ models: [{ id: 'test', name: 'Offline test', languages: [] }] });
  res.json({ models: await listModels() });
});
