# Reel Production Studio

[![Launch Reel Studio](https://github.com/codespaces/badge.svg)](https://codespaces.new/prince4424/reel-production-studio?quickstart=1)

**One tap to launch:** https://codespaces.new/prince4424/reel-production-studio?quickstart=1
Opens your existing codespace if you have one, otherwise creates it. The app starts on its own and opens in a new tab.

Paste a script, get a finished Instagram Reel. A self-hosted, phone-friendly studio that breaks a script into scenes, makes or imports pictures, video and voice, times every picture to the narration, and exports an MP4 with FFmpeg.

It is yours: your server, your SQLite database, your media folder, your source code. It does not need Claude, GitHub or any paid AI service to open, edit or export projects. AI providers are optional adapters, free ones first, and **Free-only mode is on by default and enforced by the server**.

---

## What it does

| Stage | What happens | Works offline |
|---|---|---|
| Script | Paste Hindi, English or Hinglish. | Yes |
| Scenes | Split into scenes (hook, intro, story, facts, transitions, emotional beats, ending, CTA) with visual description, image prompt, video prompt, negative prompt, camera, motion, lighting, location, mood, transition and on-screen text. Your narration is copied word for word: providers only choose where scenes start. Split, merge, reorder, add and edit by hand. | Yes (rule-based) |
| Voice | Full narration or scene by scene. ElevenLabs (word timestamps), Piper (free, local) or your own recording. Speed 0.5–2.0× (pitch preserved), trim, fades, pause shortening that can never cut a spoken word, waveform. | Piper and uploads |
| Images | One image per scene (never a collage), 9:16 by default. Regenerate, compare alternatives, approve, reject, upload, copy the prompt for any website. Batch generation only after you approve the scene plan. | Uploads, local Stable Diffusion |
| Video | Per scene: animated still (free FFmpeg Ken Burns: zoom, pan, shake) or a video clip from a paid API you approve, or from a website you use yourself and upload. | Animated stills, uploads |
| Match | Scene cuts from word timestamps, forced alignment, transcription or an offline estimate. Play each scene, nudge its cut, re-align. Speed and audio edits re-time everything automatically. | Yes (estimate) |
| Timeline | Picture, text, caption, voiceover, scene narration, music and SFX tracks. Drag, trim, split, ripple, undo/redo, zoom, playhead, live preview with audio. Music ducking, fades, loops. | Yes |
| Captions | From word timing. Hindi shaping, spoken-word highlight or karaoke, font, colour, size, position, per-line editing, SRT export. | Yes |
| Export | MP4 (H.264 + AAC). 9:16, 1:1, 16:9 · 720p, 1080p · 30 or 60 fps. Half-res preview. Verified after render: the video always lasts as long as the narration. | Yes |
| One-click | Runs every stage with free providers only, pauses at the scene plan (unless you allow it not to), and stops with a clear next step if something needs you. | Partly |
| Backup | Project ZIP export/import, full backup/restore, version history. | Yes |

---

## Run it from a phone (recommended: GitHub Codespaces)

Codespaces gives you a cloud computer from the browser. Personal GitHub accounts include free monthly Codespaces hours (check github.com/settings/billing). The app's port stays private to your GitHub login.

1. Open **github.com/prince4424/reel-production-studio** in your phone's browser.
2. Tap **Code**, then the **Codespaces** tab, then **Create codespace on main**.
3. Wait for setup (first time about 3–5 minutes: it installs FFmpeg and builds the app).
4. Open the **Ports** panel (menu ☰ → Terminal → Ports, or the bell notification). Next to port **8080 · Reel Studio**, tap the globe icon to open it. Bookmark that page.
5. Later: github.com/codespaces → open your codespace → the app starts again on its own.

Your projects are stored in `/workspaces/reel-studio-data` inside the codespace and survive stopping it. Codespaces deletes inactive codespaces after a period (30 days by default), so download a backup (Settings → Backup) regularly.

If the app is not running, open the codespace terminal and type `bash scripts/codespace-start.sh`.

## Other ways to run it

**On a computer** (Windows, macOS, Linux): install Node.js 20.19+ and FFmpeg, then run `scripts/start.sh` (or `scripts\start.bat` on Windows) and open http://localhost:8080.

**Always-on server (paid hosting)**: the `Dockerfile` builds one container with FFmpeg included. `render.yaml` deploys it to Render.com with a persistent disk (Render's starter instance and disk are paid). Set `APP_PASSWORD`. Any Docker host works (Railway, Fly.io, a VPS): mount a volume at `/data`, set `HOST=0.0.0.0` and `APP_PASSWORD`.

GitHub Pages cannot run this app: it needs a Node.js server and FFmpeg.

---

## Set up AI providers (all optional)

Open **AI providers** in the app. Every card shows what the free offer really is, the commercial-use rule, a link to get a key, and a **Check connection and quota** button. Details and sources: [docs/PROVIDERS.md](docs/PROVIDERS.md).

| Provider | Used for | Cost (checked Dec 2026) |
|---|---|---|
| Rule-based | Scene breakdown | Free, built in |
| Timing estimate | Scene timing | Free, built in |
| Piper | Voice (Hindi + English) | Free, runs on your server. Run `bash scripts/install-piper.sh` |
| Your own PC with Stable Diffusion | Images | Free, needs an NVIDIA GPU |
| Cloudflare Workers AI | Script analysis, images (FLUX.1 schnell), timing (Whisper) | 10,000 free neurons/day. Mark your plan "free" only if the account is on Workers Free |
| Pollinations | Images | Free without a key (slow: ~45 s between images, may add a logo). A key uses your pollen balance |
| Hugging Face | Images | Tiny monthly credit on free accounts |
| ElevenLabs | Voice + exact word timing | Free plan: small monthly allowance, non-commercial. Paid plans for commercial use |
| OpenAI | Script analysis, images | Paid |
| Google Veo (Gemini API) | Video clips | Paid (no free API tier) |
| Kling, Hailuo, PixVerse, Runway, Google Flow | Video clips | Website-only workflow: the app copies prompts, opens the site, you upload the clip |

**Free-only mode** (Settings, on by default): the server refuses every paid request, even with a paid key saved. With it off, each paid request shows an estimated cost and runs only after you tap Approve. Automatic and one-click runs never use paid providers. Every request and every blocked attempt is listed on the **Cost** page.

Provider plans marked "Free allowance" are treated as **paid** until you tell the app your account is on a free plan that stops at its limit instead of billing you.

---

## Daily workflow

1. **Projects** → paste the script → Create (Manual) or Create and start (One-click).
2. **Scenes** → Analyse → read each scene, edit prompts → **Approve**.
3. **Voice** → choose provider and voice → Generate (or upload your recording) → adjust speed/pauses → Approve.
4. **Images** → Generate missing images, redo or upload any you don't like → Approve.
5. **Video** (optional) → keep animated stills, or add clips for the scenes that need real motion.
6. **Match** → play scenes, nudge cuts if needed → Approve.
7. **Storyboard** → final look → Approve.
8. **Timeline** → music, SFX, captions, text, lengths → Approve.
9. **Preview** → quick render → Approve.
10. **Export** → MP4 → Download.

Every stage has **Approve** and **Auto-continue**.

---

## Backups and portability

- **Settings → Backup and restore**: one ZIP with every project, its media, scenes, timeline and history, plus settings. API keys are never included.
- **Export → Download project ZIP**: one project; import it on the Projects page of any copy of the app.
- Imports always create new projects; nothing is overwritten.
- Version history is saved before big changes (re-analysis, deleting/splitting scenes, rebuilding the timeline) and on demand.
- Format: [docs/PROJECT_FORMAT.md](docs/PROJECT_FORMAT.md).

## Security

Keys are encrypted on the server and never sent to the browser or written to logs. By default the server only listens on 127.0.0.1; it refuses to listen on a network without `APP_PASSWORD`. More: [docs/SECURITY.md](docs/SECURITY.md).

---

## Development

```
npm install
npm run dev          # API on :8080, web on :5173 (proxied)
npm test             # server tests, including an end-to-end MP4 render
npm run typecheck
npm run build && npm start
```

Stack: React 19, Vite, TypeScript, Tailwind 4, Zustand · Node.js, Express 5, Prisma 7 (SQLite via better-sqlite3, no engine binary at runtime) · FFmpeg/FFprobe/libass.

Project layout:

```
server/src/providers/   provider adapters (one file per family) + free-first router + usage ledger
server/src/services/    analysis, visuals, voice, timeline, render, pipeline, backup, versions
server/src/lib/         ffmpeg, timing (time maps, word alignment), text, crypto, storage
server/prisma/          schema + SQL migrations (applied automatically on start)
web/src/pages/steps/    one screen per workflow stage
web/src/components/     timeline editor, preview player, approval dialog, waveform
```

## What has been tested, and what has not

Tested in development (automated tests and browser checks at phone size): the whole workflow with the offline test generators, rule-based analysis, uploads, voice processing and timing, alignment estimate, timeline editing, captions, music/SFX mixing, MP4 export in every format, one-click pipeline, backup/restore, Free-only blocking, offline mode, login.

**Not yet tested against the real services** (no API keys were available during development): OpenAI, ElevenLabs, Cloudflare Workers AI, Pollinations, Hugging Face, Google Veo, Piper voices and local Stable Diffusion. Their adapters follow each provider's current documentation. When you add a key, use **Check connection and quota** first, then try one scene before a batch. Report any provider error message shown in the app and the adapter can be fixed in one file.
