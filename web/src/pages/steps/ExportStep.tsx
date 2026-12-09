import { useState } from 'react';
import clsx from 'clsx';
import { Download, Film } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { errorText } from '../../lib/api';
import { tc, ago } from '../../lib/format';
import { Button, Notice, Panel, Progress } from '../../components/ui';
import { ProjectFiles } from '../../components/ProjectFiles';

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] text-muted">{label}</p>
      <div className="flex gap-2">
        {options.map(([v, l]) => (
          <button key={String(v)} onClick={() => onChange(v)} className={clsx('tc flex h-10 flex-1 items-center justify-center rounded-md border text-sm', value === v ? 'border-tungsten text-tungsten' : 'border-line text-muted')}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ExportStep() {
  const { project, assets, jobs } = useProject();
  const [resolution, setResolution] = useState<'1080p' | '720p'>('1080p');
  const [fps, setFps] = useState<30 | 60>(30);
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1'>(project!.aspect);
  const [error, setError] = useState('');
  const renders = assets.filter((a) => a.kind === 'render');
  const job = jobs.find((j) => j.type === 'render' && !j.input?.preview && (j.status === 'queued' || j.status === 'running'));
  const failed = jobs.find((j) => j.type === 'render' && !j.input?.preview && j.status === 'error');

  async function render() {
    setError('');
    try {
      await startJob(`/api/projects/${project!.id}/render`, { resolution, fps, aspect });
    } catch (e) {
      setError(errorText(e));
    }
  }

  const size = (aspect === '9:16' ? [9, 16] : aspect === '16:9' ? [16, 9] : [1, 1]).map((x, _, arr) => Math.round(((resolution === '1080p' ? 1080 : 720) * x) / Math.min(...arr) / 2) * 2);

  return (
    <div className="space-y-4">
      <Panel className="space-y-4 p-3">
        <Choice label="Format" value={aspect} options={[['9:16', '9:16 Reel'], ['1:1', '1:1'], ['16:9', '16:9']]} onChange={setAspect} />
        <Choice label="Resolution" value={resolution} options={[['1080p', '1080p'], ['720p', '720p']]} onChange={setResolution} />
        <Choice label="Frame rate" value={fps} options={[[30, '30 fps'], [60, '60 fps']]} onChange={setFps} />
        <p className="tc text-sm text-muted">
          MP4, H.264 video, AAC audio, {size[0]}×{size[1]}, {fps} fps.{aspect !== project!.aspect && ' Pictures are re-framed (centre crop) for this format.'}
        </p>
        <Button variant="primary" className="w-full" icon={<Film className="size-4" />} busy={!!job} onClick={render}>
          Export MP4
        </Button>
        {job && (
          <div>
            <p className="mb-1.5 text-sm">{job.message || 'Queued'}</p>
            <Progress value={job.progress} />
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {failed && !job && Date.now() - new Date(failed.updatedAt).getTime() < 30 * 60_000 && <Notice tone="error">Last export failed: {failed.error}</Notice>}
      </Panel>

      {renders.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Exports</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {renders.map((r) => (
              <li key={r.id}>
                <video src={r.url} controls playsInline preload="metadata" className="w-full rounded-md border border-line bg-black" />
                <p className="tc mt-1 text-xs text-muted">
                  {r.width}×{r.height}, {r.meta?.fps} fps, {tc(r.duration)}, {(r.meta?.sizeBytes / 1e6).toFixed(1)} MB
                </p>
                <p className="text-xs text-muted">{ago(r.createdAt)}</p>
                <a href={`${r.url}?download=1`} className="mt-1 inline-flex items-center gap-1.5 text-sm text-tungsten">
                  <Download className="size-4" /> Download MP4
                </a>
                {r.meta?.warnings?.map((w: string) => (
                  <p key={w} className="mt-1 text-xs text-tungsten">
                    {w}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
      <ProjectFiles />
    </div>
  );
}
