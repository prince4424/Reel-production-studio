import { spawn, spawnSync } from 'node:child_process';
import { config } from '../config.js';
import { AppError } from './errors.js';

export interface RunOptions {
  /** Expected output duration (s), used to compute progress 0..1 */
  totalDuration?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export function ffmpegAvailable() {
  const r = spawnSync(config.ffmpegPath, ['-version'], { encoding: 'utf8' });
  const p = spawnSync(config.ffprobePath, ['-version'], { encoding: 'utf8' });
  return {
    ffmpeg: r.status === 0 ? (r.stdout.split('\n')[0] ?? 'ok') : null,
    ffprobe: p.status === 0 ? (p.stdout.split('\n')[0] ?? 'ok') : null,
  };
}

/** Runs ffmpeg with `-progress pipe:1`; rejects with the stderr tail on failure. */
export function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const full = ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', ...args];
    const child = spawn(config.ffmpegPath, full, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let buf = '';
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-8000);
    });
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) {
        const m = /^out_time_us=(\d+)/.exec(l) ?? /^out_time_ms=(\d+)/.exec(l);
        if (m && opts.totalDuration && opts.onProgress) {
          const sec = Number(m[1]) / 1e6;
          opts.onProgress(Math.max(0, Math.min(1, sec / opts.totalDuration)));
        }
      }
    });
    const onAbort = () => child.kill('SIGKILL');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => reject(new AppError(500, `FFmpeg could not start: ${e.message}`, 'ffmpeg')));
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return reject(new AppError(499, 'Cancelled', 'cancelled'));
      if (code === 0) return resolve();
      const tail = stderr.trim().split('\n').slice(-6).join('\n');
      reject(new AppError(500, `FFmpeg failed (code ${code}): ${tail}`, 'ffmpeg'));
    });
  });
}

/** Runs ffmpeg and returns stderr (used by analysis filters like silencedetect). */
export function ffmpegStderr(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(config.ffmpegPath, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(stderr) : reject(new AppError(500, `FFmpeg failed: ${stderr.slice(-500)}`, 'ffmpeg')),
    );
  });
}

export interface ProbeResult {
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  hasVideo: boolean;
}

export function probe(file: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(config.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
    ]);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new AppError(422, `Could not read media file: ${err.slice(0, 300)}`, 'probe'));
      const j = JSON.parse(out);
      const streams: any[] = j.streams ?? [];
      const v = streams.find((s) => s.codec_type === 'video');
      const a = streams.find((s) => s.codec_type === 'audio');
      const duration = Number(j.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0;
      resolve({ duration, width: v?.width, height: v?.height, hasAudio: !!a, hasVideo: !!v });
    });
  });
}

/** Returns `buckets` peak values (0..1) for drawing a waveform. */
export function waveformPeaks(file: string, buckets = 400): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const sampleRate = 4000;
    const child = spawn(config.ffmpegPath, [
      '-hide_banner', '-nostdin', '-i', file, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-',
    ], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (d) => chunks.push(d));
    child.on('error', reject);
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      const samples = Math.floor(buf.length / 2);
      if (!samples) return resolve([]);
      const per = Math.max(1, Math.floor(samples / buckets));
      const peaks: number[] = [];
      for (let b = 0; b * per < samples && peaks.length < buckets; b++) {
        let max = 0;
        for (let i = b * per; i < Math.min(samples, (b + 1) * per); i++) {
          const v = Math.abs(buf.readInt16LE(i * 2));
          if (v > max) max = v;
        }
        peaks.push(Math.round((max / 32768) * 1000) / 1000);
      }
      resolve(peaks);
    });
  });
}
