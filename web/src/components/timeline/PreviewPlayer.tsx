import { useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import { useTimeline, trackKind } from '../../store/timeline';
import type { Asset, Clip, ProjectOptions, Timeline } from '../../types';

const ease = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, p)));

/** CSS transform approximating the FFmpeg Ken Burns motion used in the render. */
function motionTransform(c: Clip, t: number) {
  const A = c.props?.motionAmount ?? 0.12;
  const p = ease((t - c.start) / Math.max(0.1, c.duration));
  const half = (A / 2) * 100;
  switch (c.props?.motion) {
    case 'zoom_in':
      return `scale(${1 + A * p})`;
    case 'zoom_out':
      return `scale(${1 + A * (1 - p)})`;
    case 'pan_left':
      return `translateX(${-half + 2 * half * p}%) scale(${1 + A})`;
    case 'pan_right':
      return `translateX(${half - 2 * half * p}%) scale(${1 + A})`;
    case 'pan_up':
      return `translateY(${-half + 2 * half * p}%) scale(${1 + A})`;
    case 'pan_down':
      return `translateY(${half - 2 * half * p}%) scale(${1 + A})`;
    case 'shake':
      return `translate(${Math.sin(t * 13) * 0.6}%, ${Math.cos(t * 11) * 0.4}%) scale(1.05)`;
    default:
      return 'none';
  }
}

const AUDIO_KINDS = ['voice', 'voice_scene', 'music', 'sfx'];

/** Keeps one <audio> per audio clip in step with the timeline clock (with music ducking under voice). */
function useAudioSync(tl: Timeline | null, assets: Asset[]) {
  const els = useRef(new Map<string, HTMLAudioElement>());
  const { playhead, playing } = useTimeline();

  const clips = useMemo(() => (tl ? tl.clips.filter((c) => AUDIO_KINDS.includes(trackKind(tl, c)) && c.assetId) : []), [tl]);

  useEffect(() => {
    const map = els.current;
    for (const c of clips) {
      const a = assets.find((x) => x.id === c.assetId);
      if (!a) continue;
      let el = map.get(c.id);
      if (!el || !el.src.endsWith(a.url)) {
        el = new Audio(a.url);
        el.preload = 'auto';
        map.set(c.id, el);
      }
    }
    for (const [k, el] of map) {
      if (!clips.some((c) => c.id === k)) {
        el.pause();
        map.delete(k);
      }
    }
  }, [clips, assets]);

  useEffect(() => () => els.current.forEach((el) => el.pause()), []);

  useEffect(() => {
    if (!tl) return;
    const voiceActive = clips.some((c) => ['voice', 'voice_scene'].includes(trackKind(tl, c)) && playhead >= c.start && playhead < c.start + c.duration);
    for (const c of clips) {
      const el = els.current.get(c.id);
      if (!el) continue;
      const track = tl.tracks.find((t) => t.id === c.trackId);
      const inside = playhead >= c.start && playhead < c.start + c.duration;
      if (!playing || !inside || track?.muted) {
        if (!el.paused) el.pause();
        continue;
      }
      const local = playhead - c.start;
      let target = (c.offset ?? 0) + local;
      if (c.props?.loop && el.duration) target = target % el.duration;
      let vol = (c.props?.volume ?? 1) * (track?.volume ?? 1);
      if (c.props?.fadeIn && local < c.props.fadeIn) vol *= local / c.props.fadeIn;
      const toEnd = c.duration - local;
      if (c.props?.fadeOut && toEnd < c.props.fadeOut) vol *= toEnd / c.props.fadeOut;
      if (c.props?.duck && voiceActive) vol *= 0.35;
      el.volume = Math.max(0, Math.min(1, vol));
      el.loop = !!c.props?.loop;
      if (el.paused) {
        el.currentTime = target;
        el.play().catch(() => {});
      } else if (Math.abs(el.currentTime - target) > 0.3) el.currentTime = target;
    }
  }, [playhead, playing, clips, tl]);

  /** Must run inside a tap handler: lets iOS Safari play audio started later by the clock. */
  return () => {
    for (const el of els.current.values()) {
      el.muted = true;
      el.play()
        .then(() => {
          el.pause();
          el.muted = false;
        })
        .catch(() => (el.muted = false));
    }
  };
}

export function PreviewPlayer({ assets, options, aspect, onUnlock }: { assets: Asset[]; options: ProjectOptions; aspect: string; onUnlock: (fn: () => void) => void }) {
  const { tl, playhead, playing } = useTimeline();
  const unlock = useAudioSync(tl, assets);
  useEffect(() => onUnlock(unlock), [onUnlock, unlock]);
  const videoEls = useRef(new Map<string, HTMLVideoElement>());

  const visuals = useMemo(() => (tl ? tl.clips.filter((c) => trackKind(tl, c) === 'video').sort((a, b) => a.start - b.start) : []), [tl]);
  const t = playhead;
  const idx = visuals.findIndex((c) => t >= c.start && t < c.start + c.duration);
  const current = idx >= 0 ? visuals[idx] : visuals.filter((c) => c.start <= t).at(-1);
  const prev = current ? visuals[visuals.indexOf(current) - 1] : undefined;
  const td = current?.props?.transitionDuration ?? 0.35;
  const inTransition = current && prev && current.props?.transition && current.props.transition !== 'none' && t - current.start < td;
  const layers = [inTransition ? prev : null, current].filter(Boolean) as Clip[];

  // Keep video elements at the right frame
  useEffect(() => {
    for (const c of layers) {
      const el = videoEls.current.get(c.id);
      if (!el) continue;
      const target = (c.offset ?? 0) + Math.max(0, t - c.start);
      if (playing) {
        if (el.paused) el.play().catch(() => {});
        if (Math.abs(el.currentTime - target) > 0.35) el.currentTime = target;
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.04) el.currentTime = target;
      }
    }
  });

  const caption = tl?.clips.find((c) => trackKind(tl, c) === 'caption' && t >= c.start && t < c.start + c.duration);
  const texts = tl?.clips.filter((c) => trackKind(tl, c) === 'text' && t >= c.start && t < c.start + c.duration) ?? [];
  const ratio = aspect === '16:9' ? 'aspect-video' : aspect === '1:1' ? 'aspect-square' : 'aspect-[9/16]';

  return (
    <div className={clsx('relative mx-auto w-full overflow-hidden rounded-md bg-black', ratio)} style={{ containerType: 'inline-size' }}>
      {layers.map((c, i) => {
        const a = assets.find((x) => x.id === c.assetId);
        const opacity = i === layers.length - 1 && inTransition ? Math.min(1, (t - c.start) / td) : 1;
        if (!a) return <div key={c.id} className="absolute inset-0 grid place-items-center text-xs text-muted">No media</div>;
        return a.kind.includes('video') ? (
          <video
            key={c.id}
            ref={(el) => {
              if (el) videoEls.current.set(c.id, el);
              else videoEls.current.delete(c.id);
            }}
            src={a.url}
            muted
            playsInline
            preload="auto"
            className="absolute inset-0 size-full object-cover"
            style={{ opacity }}
          />
        ) : (
          <img key={c.id} src={a.url} alt="" className="absolute inset-0 size-full object-cover will-change-transform" style={{ opacity, transform: motionTransform(c, t) }} />
        );
      })}
      {texts.map((c) => (
        <p
          key={c.id}
          className="absolute right-[6%] left-[6%] text-center leading-tight font-extrabold [text-shadow:0_2px_10px_rgba(0,0,0,0.8)]"
          style={{ top: `${(c.props?.y ?? 0.2) * 100}%`, transform: 'translateY(-50%)', fontSize: `${7 * (c.props?.size ?? 1)}cqw`, color: c.props?.color ?? '#fff' }}
        >
          {c.text}
        </p>
      ))}
      {caption && options.captions && <CaptionView clip={caption} t={t} options={options} />}
    </div>
  );
}

function CaptionView({ clip, t, options }: { clip: Clip; t: number; options: ProjectOptions }) {
  const local = t - clip.start;
  const words = clip.words?.length ? clip.words : (clip.text ?? '').split(/\s+/).map((w, i, arr) => ({ text: w, start: (i / arr.length) * clip.duration, end: ((i + 1) / arr.length) * clip.duration }));
  const style = options.captionStyle;
  return (
    <p
      className={clsx('absolute right-[5%] left-[5%] text-center leading-tight', style === 'clean' ? 'font-semibold' : 'font-extrabold')}
      style={{
        top: `${options.captionPosition * 100}%`,
        transform: 'translateY(-50%)',
        fontSize: `${(style === 'clean' ? 5.2 : 6.4) * options.captionSize}cqw`,
        color: options.captionColor,
        textShadow: style === 'clean' ? '0 1px 6px rgba(0,0,0,.8)' : '0 0 3px #000, 0 0 3px #000, 0 3px 8px rgba(0,0,0,.9)',
        fontFamily: options.captionFont === 'Noto Sans Devanagari' ? 'system-ui, sans-serif' : undefined,
      }}
    >
      {words.map((w, i) => (
        <span key={i} style={{ color: style !== 'clean' && local >= w.start && local < w.end + 0.05 ? options.highlightColor : undefined }}>
          {w.text}{' '}
        </span>
      ))}
    </p>
  );
}
