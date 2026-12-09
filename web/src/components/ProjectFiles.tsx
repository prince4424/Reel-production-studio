import { useEffect, useState } from 'react';
import { Download, History, Save } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { ago } from '../lib/format';
import { useProject } from '../store/project';
import { useTimeline } from '../store/timeline';
import { Button, Notice, Panel } from './ui';

/** Project ZIP export and version history (restore earlier scenes/timeline). */
export function ProjectFiles() {
  const { project, refresh } = useProject();
  const [versions, setVersions] = useState<{ id: string; label: string; createdAt: string }[]>([]);
  const [error, setError] = useState('');
  const load = () => api.get(`/api/projects/${project!.id}/versions`).then((d) => setVersions(d.versions));
  useEffect(() => {
    load();
  }, [project!.id]); // eslint-disable-line

  return (
    <Panel className="space-y-3 p-3">
      <h2 className="font-semibold">Project file and history</h2>
      <div className="flex flex-wrap gap-2">
        <a href={`/api/projects/${project!.id}/export.zip`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-raised/60 px-2.5 text-[13px]">
          <Download className="size-3.5" /> Download project ZIP
        </a>
        <Button
          size="sm"
          icon={<Save className="size-3.5" />}
          onClick={async () => {
            const label = prompt('Name this version', 'Saved version');
            if (label === null) return;
            await api.post(`/api/projects/${project!.id}/versions`, { label });
            load();
          }}
        >
          Save version now
        </Button>
      </div>
      <p className="text-xs text-muted">The ZIP opens in any copy of this app (Projects, Import). Versions are saved automatically before big changes.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <ul className="max-h-60 divide-y divide-line overflow-y-auto text-sm">
        {versions.map((v) => (
          <li key={v.id} className="flex items-center gap-2 py-1.5">
            <History className="size-3.5 text-muted" />
            <span className="min-w-0 flex-1 truncate">{v.label}</span>
            <span className="text-xs text-muted">{ago(v.createdAt)}</span>
            <Button
              size="sm"
              variant="quiet"
              onClick={async () => {
                if (!confirm(`Restore "${v.label}"? The current state is saved as a version first.`)) return;
                try {
                  await api.post(`/api/projects/${project!.id}/versions/${v.id}/restore`);
                  await refresh();
                  const p = useProject.getState().project!;
                  useTimeline.getState().load(p.id, (p.timeline as any).clips ? (p.timeline as any) : null);
                  load();
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              Restore
            </Button>
          </li>
        ))}
        {!versions.length && <li className="py-2 text-muted">No versions yet.</li>}
      </ul>
    </Panel>
  );
}
