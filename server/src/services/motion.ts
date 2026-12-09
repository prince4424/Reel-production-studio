/**
 * FFmpeg filter builders for animating stills (Ken Burns) and conforming video clips.
 * Zoom uses per-frame scaling (sub-pixel smooth, no zoompan jitter), then a crop
 * whose position can move over time for pans.
 */

export type Motion = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'pan_up' | 'pan_down' | 'shake' | 'none';

export const MOTION_LIST: Motion[] = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'shake', 'none'];

const f = (n: number) => Number(n.toFixed(4)).toString();

/**
 * Filter chain for one still image input → W×H video of `duration` seconds.
 * The input must be a looped image (`-loop 1 -framerate fps -t duration`).
 */
export function stillFilter(opts: { W: number; H: number; duration: number; fps: number; motion: Motion | string; amount?: number }) {
  const { W, H, fps } = opts;
  const d = Math.max(0.1, opts.duration);
  const A = Math.min(0.4, Math.max(0.02, opts.amount ?? 0.12));
  // eased progress 0..1 (cosine ease in/out)
  const p = `(0.5-0.5*cos(PI*min(t/${f(d)}\\,1)))`;
  let zoom = '1';
  let x = '(iw-ow)/2';
  let y = '(ih-oh)/2';
  switch (opts.motion) {
    case 'zoom_in':
      zoom = `(1+${f(A)}*${p})`;
      break;
    case 'zoom_out':
      zoom = `(1+${f(A)}*(1-${p}))`;
      break;
    case 'pan_left':
      zoom = f(1 + A);
      x = `(iw-ow)*(1-${p})`;
      break;
    case 'pan_right':
      zoom = f(1 + A);
      x = `(iw-ow)*${p}`;
      break;
    case 'pan_up':
      zoom = f(1 + A);
      y = `(ih-oh)*(1-${p})`;
      break;
    case 'pan_down':
      zoom = f(1 + A);
      y = `(ih-oh)*${p}`;
      break;
    case 'shake':
      zoom = '1.05';
      x = `(iw-ow)/2+sin(t*13)*${f(W * 0.006)}`;
      y = `(ih-oh)/2+cos(t*11)*${f(H * 0.004)}`;
      break;
    default:
      break;
  }
  // cover scale factor so the image always fills the frame
  const cover = `max(${W}/iw\\,${H}/ih)`;
  return [
    `scale=w='trunc(iw*${cover}*${zoom}/2+1)*2':h='trunc(ih*${cover}*${zoom}/2+1)*2':eval=frame:flags=bicubic`,
    `crop=${W}:${H}:x='max(0\\,min(iw-ow\\,${x}))':y='max(0\\,min(ih-oh\\,${y}))'`,
    `setsar=1`,
    `fps=${fps}`,
    `format=yuv420p`,
  ].join(',');
}

/** Filter chain for a video input: cover-crop to W×H, set fps, hold the last frame if the clip is too short. */
export function videoFilter(opts: { W: number; H: number; fps: number; duration: number; sourceDuration: number; offset: number }) {
  const available = Math.max(0, opts.sourceDuration - opts.offset);
  const pad = Math.max(0, opts.duration - available);
  const parts = [
    `scale=w='trunc(iw*max(${opts.W}/iw\\,${opts.H}/ih)/2+1)*2':h='trunc(ih*max(${opts.W}/iw\\,${opts.H}/ih)/2+1)*2'`,
    `crop=${opts.W}:${opts.H}`,
    `setsar=1`,
    `fps=${opts.fps}`,
  ];
  if (pad > 0.01) parts.push(`tpad=stop_mode=clone:stop_duration=${f(pad + 0.1)}`);
  parts.push(`trim=duration=${f(opts.duration)}`, 'setpts=PTS-STARTPTS', 'format=yuv420p');
  return parts.join(',');
}

export function frameSize(aspect: string, resolution: '720p' | '1080p' = '1080p') {
  const short = resolution === '720p' ? 720 : 1080;
  if (aspect === '16:9') return { W: Math.round((short * 16) / 9 / 2) * 2, H: short };
  if (aspect === '1:1') return { W: short, H: short };
  return { W: short, H: Math.round((short * 16) / 9 / 2) * 2 };
}

/** Generation size requested from image providers (≈1 MP, multiples of 64). */
export function generationSize(aspect: string) {
  if (aspect === '16:9') return { width: 1344, height: 768 };
  if (aspect === '1:1') return { width: 1024, height: 1024 };
  return { width: 768, height: 1344 };
}
