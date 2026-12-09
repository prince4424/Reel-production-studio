/**
 * ASS subtitle generation for burned-in captions and text overlays (rendered by libass,
 * which shapes Devanagari correctly and supports per-word highlighting).
 */
import type { Clip, Timeline } from './timeline.js';
import type { ProjectOptions } from './projects.js';

const DEVANAGARI = /[ऀ-ॿ]/;

function assTime(t: number) {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** #RRGGBB → &H00BBGGRR */
export function assColor(hex: string, alpha = 0) {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? 'FFFFFF';
  return `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}

function esc(t: string) {
  return t.replace(/\\/g, '\\\\').replace(/[{}]/g, '').replace(/\r?\n/g, '\\N');
}

/** Wraps a word in a font override if it is Devanagari, so Hindi always has glyphs. */
function fontRun(word: string, baseFont: string) {
  return DEVANAGARI.test(word) && baseFont !== 'Noto Sans Devanagari' ? `{\\fnNoto Sans Devanagari}${esc(word)}{\\fn${baseFont}}` : esc(word);
}

function lineFromWords(words: string[], baseFont: string, highlight?: { index: number; color: string; base: string }) {
  return words
    .map((w, i) => {
      const run = fontRun(w, baseFont);
      return highlight && i === highlight.index ? `{\\c${highlight.color}}${run}{\\c${highlight.base}}` : run;
    })
    .join(' ');
}

export function buildAss(tl: Timeline, opts: ProjectOptions, W: number, H: number, kindOf: (c: Clip) => string) {
  const capSize = Math.round(H * (opts.captionStyle === 'clean' ? 0.04 : 0.05) * opts.captionSize);
  const outline = Math.max(2, Math.round(H * (opts.captionStyle === 'clean' ? 0.0025 : 0.0045)));
  const base = assColor(opts.captionColor);
  const hl = assColor(opts.highlightColor);
  const font = opts.captionFont;
  const marginX = Math.round(W * 0.06);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,${font},${capSize},${opts.captionStyle === 'karaoke' ? hl : base},${base},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${outline},${Math.round(outline * 0.6)},5,${marginX},${marginX},0,1
Style: Overlay,Poppins,${Math.round(H * 0.055)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(H * 0.004))},${Math.round(H * 0.003)},5,${marginX},${marginX},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines: string[] = [];
  const cx = Math.round(W / 2);

  if (opts.captions) {
    const y = Math.round(H * opts.captionPosition);
    for (const c of tl.clips.filter((x) => kindOf(x) === 'caption' && x.text?.trim()).sort((a, b) => a.start - b.start)) {
      const words = c.text!.trim().split(/\s+/);
      const timed = c.words?.length === words.length ? c.words : words.map((_, i) => ({ start: (i / words.length) * c.duration, end: ((i + 1) / words.length) * c.duration }));
      const pos = `{\\an5\\pos(${cx},${y})}`;
      if (opts.captionStyle === 'clean') {
        lines.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.start + c.duration)},Caption,,0,0,0,,${pos}${lineFromWords(words, font)}`);
      } else if (opts.captionStyle === 'karaoke') {
        // \kf sweeps each word from SecondaryColour (base) to PrimaryColour (highlight)
        let prev = 0;
        const parts = words.map((w, i) => {
          const end = i < words.length - 1 ? timed[i + 1].start : c.duration;
          const k = Math.max(1, Math.round((end - prev) * 100));
          prev = end;
          return `{\\kf${k}}${fontRun(w, font)}`;
        });
        lines.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.start + c.duration)},Caption,,0,0,0,,${pos}${parts.join(' ')}`);
      } else {
        // One event per word: the whole line, with the spoken word highlighted
        words.forEach((_, i) => {
          const s = c.start + (i === 0 ? 0 : timed[i].start);
          const e = c.start + (i < words.length - 1 ? timed[i + 1].start : c.duration);
          if (e - s < 0.01) return;
          lines.push(`Dialogue: 0,${assTime(s)},${assTime(e)},Caption,,0,0,0,,${pos}${lineFromWords(words, font, { index: i, color: hl, base })}`);
        });
      }
    }
  }

  for (const c of tl.clips.filter((x) => kindOf(x) === 'text' && x.text?.trim())) {
    const y = Math.round(H * (c.props?.y ?? 0.2));
    const size = Math.round(H * 0.055 * (c.props?.size ?? 1));
    const color = assColor(c.props?.color ?? '#FFFFFF');
    const text = c.text!.trim().split(/\s+/).map((w) => fontRun(w, 'Poppins')).join(' ');
    lines.push(`Dialogue: 1,${assTime(c.start)},${assTime(c.start + c.duration)},Overlay,,0,0,0,,{\\an5\\pos(${cx},${y})\\fs${size}\\c${color}\\fad(150,150)}${text}`);
  }
  return header + lines.join('\n') + '\n';
}
