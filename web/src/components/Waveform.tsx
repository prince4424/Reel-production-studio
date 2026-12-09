import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { tc } from '../lib/format';

/** Waveform with scene markers and a playhead; tap to seek. */
export function Waveform({
  assetId,
  src,
  markers = [],
  height = 72,
  color = 'var(--color-voice)',
}: {
  assetId: string;
  src: string;
  markers?: { at: number; label: string }[];
  height?: number;
  color?: string;
}) {
  const [peaks, setPeaks] = useState<number[]>([]);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    api.get(`/api/media/${assetId}/waveform?buckets=300`).then((d) => {
      setPeaks(d.peaks);
      setDuration(d.duration ?? 0);
    });
  }, [assetId]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    let raf = 0;
    const tick = () => {
      setTime(a.currentTime);
      raf = requestAnimationFrame(tick);
    };
    const start = () => (raf = requestAnimationFrame(tick));
    const stop = () => {
      cancelAnimationFrame(raf);
      setTime(a.currentTime);
    };
    a.addEventListener('play', start);
    a.addEventListener('pause', stop);
    a.addEventListener('seeked', stop);
    return () => {
      cancelAnimationFrame(raf);
      a.removeEventListener('play', start);
      a.removeEventListener('pause', stop);
      a.removeEventListener('seeked', stop);
    };
  }, [src]);

  const dur = duration || audio.current?.duration || 1;
  return (
    <div>
      <div
        className="relative cursor-pointer overflow-hidden rounded-md bg-base"
        style={{ height }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (audio.current) audio.current.currentTime = ((e.clientX - r.left) / r.width) * dur;
        }}
      >
        <svg viewBox={`0 0 ${peaks.length || 1} 100`} preserveAspectRatio="none" className="absolute inset-0 size-full">
          {peaks.map((p, i) => (
            <rect key={i} x={i + 0.15} width={0.7} y={50 - Math.max(1, p * 48)} height={Math.max(2, p * 96)} fill={color} opacity={i / peaks.length <= time / dur ? 1 : 0.45} />
          ))}
        </svg>
        {markers.map((m, i) => (
          <div key={i} className="absolute top-0 bottom-0 border-l border-tungsten/80" style={{ left: `${(m.at / dur) * 100}%` }}>
            <span className="tc absolute top-0 left-0.5 text-[10px] text-tungsten">{m.label}</span>
          </div>
        ))}
        <div className="absolute top-0 bottom-0 w-px bg-paper" style={{ left: `${(time / dur) * 100}%` }} />
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <audio ref={audio} src={src} controls preload="metadata" className="h-9 min-w-0 flex-1" />
        <span className="tc text-xs text-muted">
          {tc(time)} / {tc(dur)}
        </span>
      </div>
    </div>
  );
}
