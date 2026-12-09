import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Clapperboard, Copy, Download, ExternalLink, Film, Image as ImageIcon, Play } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { api, errorText } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { tc } from '../../lib/format';
import { Button, Field, Notice, Select, Spinner } from '../../components/ui';
import { ProviderPicker } from '../../components/ProviderPicker';
import { UploadButton } from '../../components/UploadButton';
import { withApproval } from '../../components/Approval';
import type { Scene } from '../../types';
import { useNavigate } from 'react-router';

interface WebWorkflow {
  id: string;
  name: string;
  kind: string;
  url: string;
  freeUse: string;
  durations: string;
  watermark: string;
}

const MOTIONS: [string, string][] = [
  ['zoom_in', 'Slow zoom in'],
  ['zoom_out', 'Slow zoom out'],
  ['pan_left', 'Pan left'],
  ['pan_right', 'Pan right'],
  ['pan_up', 'Pan up'],
  ['pan_down', 'Pan down'],
  ['shake', 'Handheld shake'],
  ['none', 'Still'],
];

export function VideoStep() {
  const { scenes } = useProject();
  const nav = useNavigate();
  const [web, setWeb] = useState<WebWorkflow[]>([]);
  useEffect(() => {
    api.get('/api/providers').then((d) => setWeb(d.web.filter((w: WebWorkflow) => w.kind === 'video')));
  }, []);

  return (
    <div>
      <Notice tone="info">
        Every scene works as an animated still for free (FFmpeg camera motion over the image). Use a video clip only where real motion matters. No video provider offers a free API, so clips come from a paid API you approve, or from a website you use yourself and upload here.
      </Notice>
      <ol className="mt-4 space-y-3">
        {scenes.map((s, i) => (
          <SceneVideoCard key={s.id} scene={s} index={i} web={web} />
        ))}
      </ol>
      <div className="mt-6 flex justify-end">
        <Button variant="primary" onClick={() => nav('../match')}>
          Continue to matching
        </Button>
      </div>
    </div>
  );
}

function SceneVideoCard({ scene, index, web }: { scene: Scene; index: number; web: WebWorkflow[] }) {
  const { project, asset, refresh, updateSceneLocal } = useProject();
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [provider, setProvider] = useState('veo');
  const [duration, setDuration] = useState(6);
  const [site, setSite] = useState('kling');
  const [copied, setCopied] = useState('');
  const img = asset(scene.imageAssetId);
  const vid = asset(scene.videoAssetId);
  const base = `/api/projects/${project!.id}/scenes/${scene.id}`;
  const working = scene.videoStatus === 'queued' || scene.videoStatus === 'generating';
  const sceneLen = scene.startTime != null && scene.endTime != null ? scene.endTime - scene.startTime : scene.estDuration;

  async function patch(p: Partial<Scene>) {
    updateSceneLocal(scene.id, p);
    await api.patch(base, p);
    setPreview(null);
    await refresh();
  }
  async function renderPreview() {
    setPreviewBusy(true);
    setError('');
    try {
      const r = await api.post(`${base}/preview`, {});
      setPreview(`${r.asset.url}?v=${r.asset.meta.at}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPreviewBusy(false);
    }
  }
  async function generate() {
    setError('');
    try {
      await withApproval((approval) => startJob(`${base}/video`, { provider, approval, useImage: !!img, duration }));
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function copy(label: string, text: string) {
    if (await copyText(text)) {
      setCopied(label);
      setTimeout(() => setCopied(''), 1500);
    }
  }
  const chosenSite = web.find((w) => w.id === site);

  return (
    <li className="rounded-lg border border-line bg-panel p-3">
      <div className="flex gap-3">
        <div className="relative aspect-[9/16] w-24 shrink-0 overflow-hidden rounded border border-line bg-base">
          {preview ? (
            <video src={preview} autoPlay loop muted playsInline className="size-full object-cover" />
          ) : scene.mediaType === 'video' && vid ? (
            <video src={vid.url} muted loop playsInline autoPlay className="size-full object-cover" />
          ) : img ? (
            <img src={img.url} alt="" className="size-full object-cover" />
          ) : (
            <p className="p-1.5 text-[10px] text-muted">No image</p>
          )}
          <span className="tc absolute top-1 left-1 rounded bg-base/80 px-1 text-xs">{index + 1}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm">{scene.dialogue}</p>
          <p className="tc mt-0.5 text-xs text-muted">{tc(sceneLen)} of narration</p>
          <div className="mt-2 flex rounded-md border border-line p-0.5 text-sm">
            <button onClick={() => patch({ mediaType: 'image' })} className={clsx('flex h-8 flex-1 items-center justify-center gap-1.5 rounded', scene.mediaType !== 'video' ? 'bg-raised' : 'text-muted')}>
              <ImageIcon className="size-3.5" /> Animated still
            </button>
            <button
              onClick={() => (vid ? patch({ mediaType: 'video' }) : updateSceneLocal(scene.id, { mediaType: 'video' }))}
              className={clsx('flex h-8 flex-1 items-center justify-center gap-1.5 rounded', scene.mediaType === 'video' ? 'bg-raised' : 'text-muted')}
            >
              <Film className="size-3.5" /> Video clip
            </button>
          </div>
        </div>
      </div>

      {scene.mediaType !== 'video' ? (
        <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-2">
          <Field label="Camera motion">
            <Select value={scene.motion} onChange={(e) => patch({ motion: e.target.value })}>
              {MOTIONS.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Button icon={<Play className="size-4" />} busy={previewBusy} disabled={!img} onClick={renderPreview}>
            Preview
          </Button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {vid && (
            <p className="text-xs text-muted">
              Using {vid.meta?.source === 'upload' ? `uploaded clip ${vid.meta.originalName ?? ''}` : `${vid.meta?.providerName ?? ''} clip`}, {tc(vid.duration)}. Shorter clips hold their last frame; longer ones are trimmed.
            </p>
          )}
          {working && (
            <p className="flex items-center gap-2 text-sm">
              <Spinner /> Generating clip, this can take a few minutes
            </p>
          )}
          {scene.videoStatus === 'error' && <Notice tone="error">{scene.videoError}</Notice>}

          <details className="rounded-md border border-line p-2.5">
            <summary className="cursor-pointer text-sm">Make it on a website (free daily credits on some sites)</summary>
            <div className="mt-2 space-y-2">
              <Select value={site} onChange={(e) => setSite(e.target.value)}>
                {web.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
              {chosenSite && <p className="text-xs text-muted">{chosenSite.freeUse} Lengths: {chosenSite.durations}. {chosenSite.watermark}</p>}
              <div className="grid grid-cols-2 gap-1.5">
                <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => copy('video', scene.videoPrompt || scene.imagePrompt)}>
                  {copied === 'video' ? 'Copied' : 'Video prompt'}
                </Button>
                <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => copy('neg', scene.negativePrompt)}>
                  {copied === 'neg' ? 'Copied' : 'Negative prompt'}
                </Button>
                <Button
                  size="sm"
                  icon={<Copy className="size-3.5" />}
                  onClick={() =>
                    copy(
                      'i2v',
                      `Image-to-video. Use the attached image as the first frame. ${project!.aspect} vertical, ${Math.max(3, Math.min(10, Math.round(sceneLen)))} seconds. Motion: ${scene.videoPrompt || scene.camera}. Keep the subject, faces and colours identical to the image. No text.`,
                    )
                  }
                >
                  {copied === 'i2v' ? 'Copied' : 'Image-to-video notes'}
                </Button>
                {img ? (
                  <a href={`${img.url}?download=1`} className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-line bg-raised/60 text-[13px]">
                    <Download className="size-3.5" /> Scene image
                  </a>
                ) : (
                  <span />
                )}
                {chosenSite && (
                  <a href={chosenSite.url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-tungsten/60 text-[13px] text-tungsten">
                    Open {chosenSite.name} <ExternalLink className="size-3.5" />
                  </a>
                )}
                <UploadButton projectId={project!.id} kind="upload_video" sceneId={scene.id} accept="video/*" label="Upload clip" onDone={() => refresh()} onError={setError} />
              </div>
            </div>
          </details>

          <details className="rounded-md border border-line p-2.5">
            <summary className="cursor-pointer text-sm">Generate with an API (paid, asks before charging)</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <ProviderPicker capability="video" value={provider} onChange={setProvider} label="Video provider" />
              </div>
              <Field label="Clip length">
                <Select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[4, 6, 8].map((d) => (
                    <option key={d} value={d}>
                      {d} s
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end">
                <Button className="w-full" icon={<Clapperboard className="size-4" />} disabled={working || !provider} onClick={generate}>
                  {img ? 'From image' : 'From text'}
                </Button>
              </div>
            </div>
          </details>
          {!vid && !working && <p className="text-xs text-muted">Until a clip is added, this scene renders as an animated still.</p>}
        </div>
      )}
      {error && <Notice tone="error" className="mt-2">{error}</Notice>}
    </li>
  );
}
