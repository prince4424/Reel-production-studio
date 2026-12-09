import { useRef } from 'react';
import clsx from 'clsx';
import { Captions, Film, Mic, Music, Rows3, Type, Volume2, VolumeX, Zap } from 'lucide-react';
import { useTimeline, trackKind, snap } from '../../store/timeline';
import type { Asset, Clip, Timeline, TrackKind } from '../../types';

const KIND_STYLE: Record<TrackKind, { bg: string; icon: React.ReactNode; height: number }> = {
  video: { bg: 'bg-tungsten/25 border-tungsten/70', icon: <Film className="size-3.5" />, height: 56 },
  text: { bg: 'bg-paper/15 border-paper/50', icon: <Type className="size-3.5" />, height: 34 },
  caption: { bg: 'bg-paper/10 border-paper/40', icon: <Captions className="size-3.5" />, height: 34 },
  voice: { bg: 'bg-voice/25 border-voice/70', icon: <Mic className="size-3.5" />, height: 40 },
  voice_scene: { bg: 'bg-voice/25 border-voice/70', icon: <Rows3 className="size-3.5" />, height: 40 },
  music: { bg: 'bg-music/25 border-music/70', icon: <Music className="size-3.5" />, height: 40 },
  sfx: { bg: 'bg-sfx/25 border-sfx/70', icon: <Zap className="size-3.5" />, height: 36 },
};

const LABEL_W = 44;

type Drag = { mode: 'move' | 'left' | 'right'; clipId: string; x0: number; orig: Clip; started: boolean; sourceDur: number };

export function TimelineTracks({ assets }: { assets: Asset[] }) {
  const { tl, zoom, playhead, selectedId, select, setPlayhead, beginGesture, mutate, commit, ripple } = useTimeline();
  const drag = useRef<Drag | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  if (!tl) return null;
  const width = Math.max(tl.duration + 4, 10) * zoom;
  const visibleTracks = tl.tracks.filter((t) => t.kind !== 'voice_scene' || tl.clips.some((c) => c.trackId === t.id)).filter((t) => t.kind !== 'voice' || tl.clips.some((c) => c.trackId === t.id) || !tl.clips.some((c) => trackKind(tl, c) === 'voice_scene'));

  // Snap points: clip edges on other tracks + the playhead (within 8 px)
  const snapPoints = (exclude: string) => [0, playhead, ...tl.clips.filter((c) => c.id !== exclude).flatMap((c) => [c.start, c.start + c.duration])];
  const snapTo = (v: number, exclude: string) => {
    let best = snap(v);
    let dist = Infinity;
    for (const p of snapPoints(exclude)) {
      const d = Math.abs(p - v) * zoom;
      if (d < 8 && d < dist) {
        dist = d;
        best = p;
      }
    }
    return Math.max(0, best);
  };

  function onPointerDown(e: React.PointerEvent, c: Clip, mode: Drag['mode']) {
    e.stopPropagation();
    select(c.id);
    const a = assets.find((x) => x.id === c.assetId);
    const kind = trackKind(tl!, c);
    const sourceDur = a?.duration && !c.props?.loop && kind !== 'video' ? a.duration : a?.kind.includes('video') ? a.duration ?? Infinity : Infinity;
    drag.current = { mode, clipId: c.id, x0: e.clientX, orig: JSON.parse(JSON.stringify(c)), started: false, sourceDur };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (!d.started) {
      if (Math.abs(dx) < 5) return;
      d.started = true;
      beginGesture();
    }
    const dt = dx / zoom;
    mutate((t) => {
      const c = t.clips.find((x) => x.id === d.clipId);
      if (!c) return;
      const o = d.orig;
      const kind = trackKind(t, c);
      if (d.mode === 'move') {
        c.start = snapTo(o.start + dt, c.id);
      } else if (d.mode === 'left') {
        const maxShift = o.duration - 0.1;
        const minShift = -(o.offset ?? (kind === 'video' || kind === 'caption' || kind === 'text' ? Infinity : 0));
        const shift = Math.min(maxShift, Math.max(minShift, snapTo(o.start + dt, c.id) - o.start));
        c.start = o.start + shift;
        c.duration = o.duration - shift;
        if (c.assetId) c.offset = Math.max(0, (o.offset ?? 0) + shift);
      } else {
        const maxDur = d.sourceDur - (o.offset ?? 0);
        const newDur = Math.min(maxDur, Math.max(0.1, snapTo(o.start + o.duration + dt, c.id) - o.start));
        c.duration = newDur;
        // Ripple: later clips on the visual track follow this scene's new length.
        // Positions come from the state before the gesture, so moves never compound.
        const before = useTimeline.getState().past.at(-1);
        if (kind === 'video' && ripple && before) {
          const delta = newDur - o.duration;
          for (const x of t.clips) {
            const ox = before.clips.find((y) => y.id === x.id);
            if (ox && x.trackId === c.trackId && x.id !== c.id && ox.start >= o.start + o.duration - 0.001) x.start = Math.max(0, ox.start + delta);
          }
        }
      }
    });
  }

  function onPointerUp() {
    drag.current = null;
  }

  function scrub(e: React.PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPlayhead((e.clientX - r.left) / zoom);
  }

  const step = zoom >= 80 ? 1 : zoom >= 30 ? 2 : zoom >= 15 ? 5 : 10;
  const ticks = Array.from({ length: Math.ceil(width / zoom / step) + 1 }, (_, i) => i * step);

  return (
    <div className="flex overflow-hidden rounded-lg border border-line bg-panel select-none">
      <div className="shrink-0 border-r border-line bg-panel" style={{ width: LABEL_W }}>
        <div className="h-6 border-b border-line" />
        {visibleTracks.map((t) => (
          <div key={t.id} className="flex items-center justify-center border-b border-line/70 text-muted" style={{ height: KIND_STYLE[t.kind as TrackKind].height }} title={t.name}>
            <button
              aria-label={`${t.muted ? 'Unmute' : 'Mute'} ${t.name}`}
              className="flex flex-col items-center gap-0.5"
              onClick={() =>
                ['voice', 'voice_scene', 'music', 'sfx'].includes(t.kind) &&
                commit((x) => {
                  const tr = x.tracks.find((y) => y.id === t.id)!;
                  tr.muted = !tr.muted;
                })
              }
            >
              {KIND_STYLE[t.kind as TrackKind].icon}
              {['voice', 'voice_scene', 'music', 'sfx'].includes(t.kind) && (t.muted ? <VolumeX className="size-3 text-bad" /> : <Volume2 className="size-3 opacity-50" />)}
            </button>
          </div>
        ))}
      </div>
      <div ref={scrollRef} className="relative overflow-x-auto overflow-y-hidden" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div className="relative" style={{ width }}>
          <div className="relative h-6 cursor-pointer border-b border-line" onPointerDown={scrub} onPointerMove={(e) => e.buttons && scrub(e)}>
            {ticks.map((s) => (
              <span key={s} className="tc absolute top-0 h-full border-l border-line pl-1 text-[10px] text-muted" style={{ left: s * zoom }}>
                {s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`}
              </span>
            ))}
          </div>
          {visibleTracks.map((t) => (
            <div key={t.id} className="relative border-b border-line/70" style={{ height: KIND_STYLE[t.kind as TrackKind].height }} onPointerDown={() => select(null)}>
              {tl.clips
                .filter((c) => c.trackId === t.id)
                .map((c) => (
                  <ClipView key={c.id} clip={c} tl={tl} zoom={zoom} selected={c.id === selectedId} asset={assets.find((a) => a.id === c.assetId)} kind={t.kind as TrackKind} onPointerDown={onPointerDown} />
                ))}
            </div>
          ))}
          <div className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-paper" style={{ left: playhead * zoom }} />
          <div className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-muted/60" style={{ left: tl.duration * zoom }} />
        </div>
      </div>
    </div>
  );
}

function ClipView({
  clip,
  tl,
  zoom,
  selected,
  asset,
  kind,
  onPointerDown,
}: {
  clip: Clip;
  tl: Timeline;
  zoom: number;
  selected: boolean;
  asset?: Asset;
  kind: TrackKind;
  onPointerDown: (e: React.PointerEvent, c: Clip, mode: 'move' | 'left' | 'right') => void;
}) {
  const s = KIND_STYLE[kind];
  const w = Math.max(6, clip.duration * zoom);
  const label =
    kind === 'caption' || kind === 'text'
      ? clip.text
      : kind === 'video'
        ? `${(tl.clips.filter((c) => c.trackId === clip.trackId).sort((a, b) => a.start - b.start).findIndex((c) => c.id === clip.id) + 1)}`
        : asset?.meta?.originalName ?? (kind === 'voice' ? 'Voiceover' : kind);
  return (
    <div
      role="button"
      aria-label={`${kind} clip ${label ?? ''}`}
      aria-pressed={selected}
      onPointerDown={(e) => onPointerDown(e, clip, 'move')}
      className={clsx('absolute top-1 bottom-1 touch-none overflow-hidden rounded border text-[11px] leading-tight', s.bg, selected && 'ring-2 ring-paper')}
      style={{ left: clip.start * zoom, width: w }}
    >
      {kind === 'video' && asset && !asset.kind.includes('video') && w > 24 && <img src={asset.url} alt="" className="pointer-events-none absolute inset-0 size-full object-cover opacity-55" draggable={false} />}
      {kind === 'video' && asset?.kind.includes('video') && <Film className="pointer-events-none absolute right-1 bottom-1 size-3.5 opacity-80" />}
      <span className="pointer-events-none relative block truncate px-1.5 pt-0.5 font-medium">{label}</span>
      {selected && (
        <>
          <span onPointerDown={(e) => onPointerDown(e, clip, 'left')} className="absolute top-0 bottom-0 left-0 w-3 cursor-ew-resize touch-none bg-paper/80" aria-label="Trim start" />
          <span onPointerDown={(e) => onPointerDown(e, clip, 'right')} className="absolute top-0 right-0 bottom-0 w-3 cursor-ew-resize touch-none bg-paper/80" aria-label="Trim end" />
        </>
      )}
    </div>
  );
}
