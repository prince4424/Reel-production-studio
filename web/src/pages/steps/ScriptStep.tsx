import { useEffect, useRef, useState } from 'react';
import { useProject } from '../../store/project';
import { api } from '../../lib/api';
import { wordCount } from '../../lib/format';
import { Textarea } from '../../components/ui';
import { StageFooter } from '../../components/StageFooter';

export function ScriptStep() {
  const { project, setProject } = useProject();
  const [script, setScript] = useState(project!.script);
  const [state, setState] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function change(v: string) {
    setScript(v);
    setState('unsaved');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState('saving');
      const r = await api.patch(`/api/projects/${project!.id}`, { script: v });
      setProject({ script: v, stages: r.project.stages });
      setState('saved');
    }, 700);
  }

  const words = wordCount(script);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">Script</h2>
        <span className="tc text-xs text-muted">
          {words} words, about {Math.round(words / 2.6)} s, {state === 'saved' ? 'saved' : state === 'saving' ? 'saving' : 'editing'}
        </span>
      </div>
      <Textarea
        rows={18}
        value={script}
        onChange={(e) => change(e.target.value)}
        placeholder="Paste the complete script. Every sentence is kept word for word in the scenes and voiceover."
        className="text-[16px]"
      />
      <p className="mt-2 text-sm text-muted">Changing the script after analysis marks the scene breakdown as out of date. Your existing scenes stay until you re-analyze.</p>
      <StageFooter stage="script" next="scenes" canApprove={!!script.trim() && state === 'saved'} />
    </div>
  );
}
