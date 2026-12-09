import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { Button } from './ui';

/** File picker that uploads straight to the project (optionally attached to a scene). */
export function UploadButton({
  projectId,
  kind,
  sceneId,
  accept,
  label = 'Upload',
  size = 'sm',
  onDone,
  onError,
}: {
  projectId: string;
  kind: 'upload_image' | 'upload_video' | 'music' | 'sfx' | 'voice_full' | 'voice_scene';
  sceneId?: string;
  accept: string;
  label?: string;
  size?: 'sm' | 'md';
  onDone?: (asset: any) => void;
  onError?: (msg: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          try {
            const r = await api.upload(`/api/projects/${projectId}/uploads`, file, { kind, ...(sceneId ? { sceneId } : {}) });
            onDone?.(r.asset);
          } catch (err) {
            onError?.(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button size={size} icon={<Upload className="size-4" />} busy={busy} onClick={() => ref.current?.click()}>
        {label}
      </Button>
    </>
  );
}
