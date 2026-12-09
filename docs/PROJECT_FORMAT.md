# Project format

Everything lives under `DATA_DIR` (default `server/data`, Codespaces `/workspaces/reel-studio-data`, Docker `/data`):

```
DATA_DIR/
  app.db                 SQLite database (projects, scenes, assets, jobs, settings, usage, versions)
  .secret                key used to encrypt saved API keys (keep it with app.db)
  projects/<projectId>/
    images/ videos/ audio/ uploads/ renders/ previews/ imported/
  tmp/                   scratch space, safe to delete while the app is stopped
```

Back up the whole `DATA_DIR` folder, or use the in-app backup.

## Project ZIP (`reel-production-studio/project`, version 1)

```
reel-project.json
media/<assetId>.<ext>
```

`reel-project.json`:

```jsonc
{
  "format": "reel-production-studio/project",
  "version": 1,
  "exportedAt": "2026-12-09T10:00:00.000Z",
  "project":  { /* Project row: name, script, mode, aspect, stages, analysis, voiceMode,
                   voiceSettings, audioProcessing, fullVoiceAssetId, timeline, options (JSON strings) */ },
  "scenes":   [ /* Scene rows in order: dialogue, prompts, motion, transition, timing, chosen assets */ ],
  "assets":   [ /* Asset rows: kind, mime, duration, width, height, meta, sceneId, file: "media/<id>.<ext>" */ ],
  "versions": [ /* ProjectVersion rows: label, data (JSON snapshot of project + scenes) */ ]
}
```

Asset kinds: `image`, `upload_image`, `video`, `upload_video`, `voice_raw` (unprocessed full narration), `voice_full` (processed), `voice_scene_raw`, `voice_scene`, `music`, `sfx`, `render`.

### Timeline (`project.timeline`)

```jsonc
{
  "version": 1,
  "duration": 27.56,
  "tracks": [{ "id": "video", "kind": "video", "name": "Images and video", "muted": false, "volume": 1 }, ...],
  "clips": [{
    "id": "clp_x", "trackId": "video", "start": 0, "duration": 4.9,
    "offset": 0,               // seconds into the source media
    "assetId": "ast_y", "sceneId": "scn_z",
    "text": "caption or overlay text",
    "words": [{ "text": "क्या", "start": 0, "end": 0.3 }],   // caption word timing, relative to clip start
    "props": { "motion": "zoom_in", "motionAmount": 0.12, "transition": "fade", "transitionDuration": 0.35,
               "volume": 1, "fadeIn": 0, "fadeOut": 0, "duck": true, "loop": true, "y": 0.2, "size": 1, "color": "#FFFFFF" }
  }]
}
```

Track kinds: `video`, `text`, `caption`, `voice`, `voice_scene`, `music`, `sfx`.

### Full backup ZIP

```
projects/<projectId>/reel-project.json
projects/<projectId>/media/...
settings.json      app settings + provider choices (no API keys)
```

### Importing

Imports always create new projects: every project, scene, asset and version id in the manifest is replaced with a new one (ids are unique random tokens, so the replacement is exact). Previews and voice samples are not exported; final renders only if you tick "Include exported MP4s".
