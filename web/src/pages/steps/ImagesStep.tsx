import { useState } from 'react';
import { Link } from 'react-router';
import clsx from 'clsx';
import { Check, Copy, ImagePlus, RefreshCw, X } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { api, errorText } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { Button, Notice, Spinner } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';
import { ProviderPicker } from '../../components/ProviderPicker';
import { UploadButton } from '../../components/UploadButton';
import { withApproval } from '../../components/Approval';
import type { Asset, Scene } from '../../types';

export function ImagesStep() {
  const { project, scenes, assets, refresh, jobs } = useProject();
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const plannedApproved = project!.stages.scenes?.status === 'approved';
  const batchRunning = jobs.some((j) => j.type === 'images' && (j.status === 'queued' || j.status === 'running'));
  const withImage = scenes.filter((s) => s.imageAssetId).length;
  const missing = scenes.length - withImage;

  async function batch() {
    setBusy(true);
    setError('');
    try {
      await withApproval((approval) => startJob(`/api/projects/${project!.id}/images`, { provider: provider || undefined, approval }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!scenes.length) {
    return (
      <Notice tone="info">
        No scenes yet. <Link to="../scenes" className="text-tungsten underline">Create the scene breakdown first.</Link>
      </Notice>
    );
  }

  return (
    <div>
      <div className="grid gap-3 rounded-lg border border-line bg-panel p-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <ProviderPicker capability="image" value={provider} onChange={setProvider} label="Generate with" />
        <Button variant="primary" icon={<ImagePlus className="size-4" />} busy={busy || batchRunning} disabled={!plannedApproved || !missing} onClick={batch}>
          {missing ? `Generate ${missing} missing image${missing === 1 ? '' : 's'}` : 'All scenes have images'}
        </Button>
        <p className="text-xs text-muted sm:col-span-2">
          {withImage} of {scenes.length} scenes have an image. Images are made one per scene, never as a collage. Each new image is kept as an alternative you can switch back to.
        </p>
      </div>
      {!plannedApproved && (
        <Notice tone="warn" className="mt-3">
          Batch generation waits until you approve the scene plan and its image prompts. <Link to="../scenes" className="text-tungsten underline">Review scenes</Link>. Single images below work any time.
        </Notice>
      )}
      {error && <Notice tone="error" className="mt-3">{error}</Notice>}

      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {scenes.map((s, i) => (
          <SceneImageCard key={s.id} scene={s} index={i} provider={provider} alternatives={assets.filter((a) => a.sceneId === s.id && (a.kind === 'image' || a.kind === 'upload_image'))} onError={setError} refresh={refresh} />
        ))}
      </ul>

      <StageFooter stage="images" next="video" canApprove={scenes.every((s) => s.imageAssetId || s.videoAssetId)} blocker={missing ? `${missing} scene(s) still need an image or video.` : undefined} />
    </div>
  );
}

function SceneImageCard({
  scene,
  index,
  provider,
  alternatives,
  onError,
  refresh,
}: {
  scene: Scene;
  index: number;
  provider: string;
  alternatives: Asset[];
  onError: (m: string) => void;
  refresh: () => Promise<void>;
}) {
  const { project, asset, updateSceneLocal } = useProject();
  const [copied, setCopied] = useState(false);
  const img = asset(scene.imageAssetId);
  const base = `/api/projects/${project!.id}/scenes/${scene.id}`;
  const working = scene.imageStatus === 'queued' || scene.imageStatus === 'generating';

  async function generate() {
    onError('');
    try {
      await withApproval((approval) => startJob(`${base}/image`, { provider: provider || undefined, approval }));
    } catch (e) {
      onError(errorText(e));
    }
  }
  async function patch(p: Partial<Scene>) {
    updateSceneLocal(scene.id, p);
    await api.patch(base, p);
    await refresh();
  }

  return (
    <li className="flex flex-col">
      <div className={clsx('relative aspect-[9/16] overflow-hidden rounded-md border bg-panel', scene.imageStatus === 'approved' ? 'border-ok' : scene.imageStatus === 'rejected' ? 'border-bad' : 'border-line')}>
        {img ? <img src={img.url} alt={`Scene ${index + 1}`} className={clsx('size-full object-cover', working && 'opacity-40')} loading="lazy" /> : null}
        {!img && !working && <p className="p-2 text-xs leading-snug text-muted">{scene.imagePrompt || scene.dialogue}</p>}
        {working && (
          <div className="absolute inset-0 grid place-items-center">
            <span className="flex items-center gap-2 rounded bg-base/80 px-2 py-1 text-xs">
              <Spinner /> {scene.imageStatus === 'queued' ? 'Queued' : 'Generating'}
            </span>
          </div>
        )}
        <span className="tc absolute top-1.5 left-1.5 rounded bg-base/80 px-1.5 py-0.5 text-xs">{index + 1}</span>
        {scene.imageStatus === 'approved' && <Check className="absolute top-1.5 right-1.5 size-5 rounded-full bg-ok p-0.5 text-[#0d1f13]" />}
      </div>
      <p className="mt-1.5 line-clamp-2 text-xs text-muted">{scene.dialogue}</p>
      {img?.meta?.providerName && <p className="truncate text-[11px] text-muted/80">{img.meta.providerName} {img.meta.model}</p>}
      {img?.meta?.source === 'upload' && <p className="text-[11px] text-muted/80">Uploaded</p>}
      {scene.imageStatus === 'error' && <p className="mt-1 text-xs text-bad">{scene.imageError}</p>}

      {alternatives.length > 1 && (
        <div className="scroll-x mt-1.5 flex gap-1">
          {alternatives.map((a) => (
            <button key={a.id} onClick={() => patch({ imageAssetId: a.id })} className={clsx('h-12 w-7 shrink-0 overflow-hidden rounded border', a.id === scene.imageAssetId ? 'border-tungsten' : 'border-line opacity-70')} aria-label="Use this alternative">
              <img src={a.url} alt="" className="size-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <Button size="sm" icon={<RefreshCw className="size-3.5" />} disabled={working} onClick={generate}>
          {img ? 'Redo' : 'Generate'}
        </Button>
        <UploadButton projectId={project!.id} kind="upload_image" sceneId={scene.id} accept="image/*" onDone={() => refresh()} onError={onError} />
        {img && (
          <>
            <Button size="sm" icon={<Check className="size-3.5" />} variant={scene.imageStatus === 'approved' ? 'primary' : 'ghost'} onClick={() => patch({ imageStatus: 'approved' })}>
              Approve
            </Button>
            <Button size="sm" icon={<X className="size-3.5" />} onClick={() => patch({ imageStatus: 'rejected' })}>
              Reject
            </Button>
          </>
        )}
        <Button
          size="sm"
          className="col-span-2"
          variant="quiet"
          icon={<Copy className="size-3.5" />}
          onClick={async () => {
            setCopied(await copyText(`${scene.imagePrompt}\n\nNegative: ${scene.negativePrompt}`));
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? 'Prompt copied' : 'Copy prompt for another site'}
        </Button>
      </div>
    </li>
  );
}
