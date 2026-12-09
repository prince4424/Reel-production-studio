import { Copy, Trash2 } from 'lucide-react';
import { useTimeline, trackKind, newId } from '../../store/timeline';
import { Button, Field, Input, Select, Slider, Textarea, Toggle } from '../ui';
import type { Asset, Clip } from '../../types';

const MOTIONS = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'shake', 'none'];
const TRANSITIONS = ['none', 'fade', 'fadeblack', 'dissolve', 'slideleft', 'slideup', 'circleopen', 'zoomin'];

function NumberField({ label, value, onChange, step = 0.05, min = 0 }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <Field label={label}>
      <Input
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        defaultValue={Number(value.toFixed(3))}
        key={value.toFixed(3)}
        onBlur={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && Math.abs(v - value) > 0.0005) onChange(Math.max(min, v));
        }}
      />
    </Field>
  );
}

export function Inspector({ assets }: { assets: Asset[] }) {
  const { tl, selectedId, commit, deleteSelected, select, ripple } = useTimeline();
  const clip = tl?.clips.find((c) => c.id === selectedId);
  if (!tl || !clip) return <p className="text-sm text-muted">Tap a clip to edit it. Drag clips to move them; drag the white edges to trim. Split cuts at the playhead.</p>;
  const kind = trackKind(tl, clip);
  const asset = assets.find((a) => a.id === clip.assetId);
  const isAudio = ['voice', 'voice_scene', 'music', 'sfx'].includes(kind);
  const edit = (fn: (c: Clip) => void) =>
    commit((t) => {
      const c = t.clips.find((x) => x.id === clip.id);
      if (c) fn(c);
    });
  const setProp = (k: string, v: unknown) =>
    edit((c) => {
      c.props = { ...(c.props ?? {}), [k]: v };
    });

  const clipId = clip.id;
  function setDuration(v: number) {
    commit((t) => {
      const c = t.clips.find((x) => x.id === clipId)!;
      const maxDur = asset?.duration && isAudio && !c.props?.loop ? asset.duration - (c.offset ?? 0) : Infinity;
      const nd = Math.min(maxDur, Math.max(0.1, v));
      const delta = nd - c.duration;
      if (kind === 'video' && ripple) for (const x of t.clips) if (x.trackId === c.trackId && x.id !== c.id && x.start >= c.start + c.duration - 0.001) x.start += delta;
      c.duration = nd;
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto font-medium">
          {kind === 'video' ? 'Scene picture' : kind === 'caption' ? 'Caption' : kind === 'text' ? 'Text overlay' : kind === 'music' ? 'Music' : kind === 'sfx' ? 'Sound effect' : 'Voiceover'}
        </h3>
        <Button
          size="sm"
          icon={<Copy className="size-3.5" />}
          onClick={() => {
            const id = newId();
            commit((t) => {
              t.clips.push({ ...JSON.parse(JSON.stringify(clip)), id, start: clip.start + clip.duration });
            });
            select(id);
          }}
        >
          Duplicate
        </Button>
        <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={deleteSelected}>
          Delete
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="Start (s)" value={clip.start} onChange={(v) => edit((c) => (c.start = v))} />
        <NumberField label="Duration (s)" value={clip.duration} min={0.1} onChange={setDuration} />
        {(isAudio || asset?.kind.includes('video')) && <NumberField label="Source start (s)" value={clip.offset ?? 0} onChange={(v) => edit((c) => (c.offset = v))} />}
      </div>

      {kind === 'video' && (
        <>
          {!asset?.kind.includes('video') && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Camera motion">
                <Select value={clip.props?.motion ?? 'zoom_in'} onChange={(e) => setProp('motion', e.target.value)}>
                  {MOTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Slider label="Motion strength" value={clip.props?.motionAmount ?? 0.12} min={0.03} max={0.3} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProp('motionAmount', v)} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Transition in">
              <Select value={clip.props?.transition ?? 'none'} onChange={(e) => setProp('transition', e.target.value)}>
                {TRANSITIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </Field>
            <Slider label="Transition length" value={clip.props?.transitionDuration ?? 0.35} min={0.1} max={1.5} step={0.05} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => setProp('transitionDuration', v)} />
          </div>
        </>
      )}

      {isAudio && (
        <div className="grid grid-cols-2 gap-3">
          <Slider label="Volume" value={clip.props?.volume ?? 1} min={0} max={2} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProp('volume', v)} />
          <div />
          <Slider label="Fade in" value={clip.props?.fadeIn ?? 0} min={0} max={5} step={0.1} format={(v) => `${v.toFixed(1)} s`} onChange={(v) => setProp('fadeIn', v)} />
          <Slider label="Fade out" value={clip.props?.fadeOut ?? 0} min={0} max={5} step={0.1} format={(v) => `${v.toFixed(1)} s`} onChange={(v) => setProp('fadeOut', v)} />
          {kind === 'music' && (
            <>
              <Toggle checked={!!clip.props?.duck} onChange={(v) => setProp('duck', v)} label="Duck under voice" hint="Lowers music while narration plays" />
              <Toggle checked={!!clip.props?.loop} onChange={(v) => setProp('loop', v)} label="Loop" hint="Repeat if the song is shorter" />
            </>
          )}
        </div>
      )}

      {(kind === 'caption' || kind === 'text') && (
        <Field label="Text">
          <Textarea
            rows={2}
            defaultValue={clip.text}
            key={clip.id}
            onBlur={(e) =>
              e.target.value !== clip.text &&
              edit((c) => {
                c.text = e.target.value;
                if (kind === 'caption') {
                  // Spread new words evenly; exact word timing applies to unchanged captions only
                  const ws = e.target.value.split(/\s+/).filter(Boolean);
                  c.words = ws.map((w, i) => ({ text: w, start: (i / ws.length) * c.duration, end: ((i + 1) / ws.length) * c.duration }));
                }
              })
            }
          />
        </Field>
      )}
      {kind === 'text' && (
        <div className="grid grid-cols-3 gap-3">
          <Slider label="Position" value={clip.props?.y ?? 0.2} min={0.05} max={0.95} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProp('y', v)} />
          <Slider label="Size" value={clip.props?.size ?? 1} min={0.5} max={2} step={0.05} format={(v) => `${v.toFixed(2)}x`} onChange={(v) => setProp('size', v)} />
          <Field label="Colour">
            <Input type="color" value={clip.props?.color ?? '#ffffff'} onChange={(e) => setProp('color', e.target.value)} className="p-1" />
          </Field>
        </div>
      )}
    </div>
  );
}
