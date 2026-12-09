import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button, Notice, Panel } from './ui';

/** Full backup download and restore (restores as new projects; never overwrites). */
export function BackupPanel() {
  const [renders, setRenders] = useState(false);
  const [restoreSettings, setRestoreSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  return (
    <Panel className="space-y-3 p-4">
      <h2 className="font-semibold">Backup and restore</h2>
      <p className="text-sm text-muted">One ZIP with every project, its media, scenes, timeline and version history, plus app settings. API keys are never included. The format is documented in docs/PROJECT_FORMAT.md, so your work is never locked in.</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={renders} onChange={(e) => setRenders(e.target.checked)} /> Include exported MP4s (bigger file)
      </label>
      <a href={`/api/backup.zip${renders ? '?renders=1' : ''}`} className="inline-flex h-10 items-center gap-2 rounded-md bg-tungsten px-3.5 text-sm font-medium text-[#1a1206]">
        <Download className="size-4" /> Download full backup
      </a>
      <div className="border-t border-line pt-3">
        <label className="mb-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={restoreSettings} onChange={(e) => setRestoreSettings(e.target.checked)} /> Also restore settings and provider choices
        </label>
        <input
          ref={file}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            setMsg(null);
            try {
              const r = await api.upload('/api/import', f, { restoreSettings: String(restoreSettings) });
              setMsg({ tone: 'ok', text: `Restored ${r.imported.length} project(s). They appear on the Projects page.` });
            } catch (err) {
              setMsg({ tone: 'error', text: errorText(err) });
            } finally {
              setBusy(false);
            }
          }}
        />
        <Button icon={<Upload className="size-4" />} busy={busy} onClick={() => file.current?.click()}>
          Restore from a backup or project ZIP
        </Button>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </Panel>
  );
}
