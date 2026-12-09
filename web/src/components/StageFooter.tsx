import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, Zap } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useProject } from '../store/project';
import { Button, Notice } from './ui';
import type { StageKey } from '../types';

/** Every stage ends with: approve and move on, or let the pipeline continue from here. */
export function StageFooter({
  stage,
  next,
  canApprove = true,
  blocker,
  autoFrom,
}: {
  stage: StageKey;
  next?: string;
  canApprove?: boolean;
  blocker?: string;
  autoFrom?: StageKey;
}) {
  const nav = useNavigate();
  const { project, refresh } = useProject();
  const [busy, setBusy] = useState<'' | 'approve' | 'auto'>('');
  const [error, setError] = useState('');
  const approved = project?.stages[stage]?.status === 'approved';

  async function approve() {
    setBusy('approve');
    setError('');
    try {
      await api.post(`/api/projects/${project!.id}/stages/${stage}`, { status: 'approved' });
      await refresh();
      if (next) nav(`../${next}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  async function auto() {
    setBusy('auto');
    setError('');
    try {
      await api.post(`/api/projects/${project!.id}/pipeline`, { from: autoFrom ?? stage });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="sticky bottom-0 z-20 -mx-3 mt-6 border-t border-line bg-base/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:px-4">
      {error && <Notice tone="error" className="mb-2">{error}</Notice>}
      {blocker && !approved && <p className="mb-2 text-sm text-muted">{blocker}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          className="flex-1 sm:flex-none"
          icon={<Check className="size-4" />}
          busy={busy === 'approve'}
          disabled={!canApprove}
          onClick={approve}
        >
          {approved ? 'Next step' : 'Approve'}
        </Button>
        <Button className="flex-1 sm:flex-none" icon={<Zap className="size-4" />} busy={busy === 'auto'} onClick={auto}>
          Auto-continue
        </Button>
      </div>
    </div>
  );
}
