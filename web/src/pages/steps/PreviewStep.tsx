import { useState } from 'react';
import { Link } from 'react-router';
import { Film } from 'lucide-react';
import { useProject, startJob } from '../../store/project';
import { errorText } from '../../lib/api';
import { tc, ago } from '../../lib/format';
import { Button, Notice, Panel, Progress } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';

/** Fast half-resolution render of the exact export pipeline, to check the whole reel on the phone. */
export function PreviewStep() {
  const { project, assets, jobs } = useProject();
  const [error, setError] = useState('');
  const preview = assets.find((a) => a.kind === 'render_preview');
  const job = jobs.find((j) => j.type === 'render' && j.input?.preview && (j.status === 'queued' || j.status === 'running'));
  const hasTimeline = !!(project!.timeline as any).clips?.length;

  async function render() {
    setError('');
    try {
      await startJob(`/api/projects/${project!.id}/render`, { preview: true, resolution: '1080p', fps: 30 });
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        A quick half-resolution render with the same motion, transitions, captions and audio mix as the final MP4. For instant playback while editing, use the player on the{' '}
        <Link to="../timeline" className="text-tungsten underline">
          Timeline
        </Link>
        .
      </p>
      {!hasTimeline && <Notice tone="info">The timeline is built automatically from the scenes when you render.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <Button variant="primary" icon={<Film className="size-4" />} busy={!!job} onClick={render}>
        {preview ? 'Render a new preview' : 'Render preview'}
      </Button>
      {job && (
        <Panel className="p-3">
          <p className="mb-1.5 text-sm">{job.message || 'Queued'}</p>
          <Progress value={job.progress} />
        </Panel>
      )}
      {preview && (
        <div className="mx-auto max-w-[360px]">
          <video key={preview.id} src={preview.url} controls playsInline className="w-full rounded-md border border-line bg-black" />
          <p className="tc mt-1.5 text-xs text-muted">
            {preview.width}×{preview.height}, {tc(preview.duration)}, made {ago(preview.createdAt)}
          </p>
          {preview.meta?.warnings?.map((w: string) => (
            <Notice key={w} tone="warn" className="mt-2">
              {w}
            </Notice>
          ))}
        </div>
      )}
      <StageFooter stage="preview" next="export" canApprove={!!preview} blocker={!preview ? 'Render a preview to approve this step.' : undefined} />
    </div>
  );
}
