import { describe, it, expect } from 'vitest';
import { buildEditPlan, mapTime, plannedDuration, sceneTimings, estimateWords, alignTokens, parseSilences } from '../src/lib/timing.js';

describe('audio edit plan', () => {
  it('speed change rescales every timestamp', () => {
    const { plan } = buildEditPlan({ duration: 45, trimStart: 0, trimEnd: 0, speed: 1.5, removeSilence: false, silences: [], minSilence: 0.6, keepSilence: 0.2 });
    expect(plannedDuration(plan)).toBeCloseTo(30, 3);
    expect(mapTime(plan, 30)).toBeCloseTo(20, 3);
  });

  it('a 45 s voiceover at 0.5x becomes 90 s (never truncated)', () => {
    const { plan } = buildEditPlan({ duration: 45, trimStart: 0, trimEnd: 0, speed: 0.5, removeSilence: false, silences: [], minSilence: 0.6, keepSilence: 0.2 });
    expect(plannedDuration(plan)).toBeCloseTo(90, 3);
  });

  it('shortens long pauses but never cuts inside a word', () => {
    const words = [
      { text: 'hello', start: 0.1, end: 0.5 },
      { text: 'quiet', start: 1.2, end: 1.5 }, // quiet word inside a "silence" region
      { text: 'world', start: 3.0, end: 3.4 },
    ];
    const r = buildEditPlan({
      duration: 4,
      trimStart: 0,
      trimEnd: 0,
      speed: 1,
      removeSilence: true,
      silences: [{ start: 0.5, end: 3.0 }],
      minSilence: 0.6,
      keepSilence: 0.2,
      words,
    });
    for (const w of words) {
      const inside = r.plan.keep.some((k) => w.start >= k.start - 1e-6 && w.end <= k.end + 1e-6);
      expect(inside, `${w.text} kept`).toBe(true);
    }
    expect(r.removedSeconds).toBeGreaterThan(0.5);
    // order and spacing preserved after mapping
    expect(mapTime(r.plan, 3.0)).toBeGreaterThan(mapTime(r.plan, 1.5));
  });

  it('clamps trims that would cut the first or last word', () => {
    const r = buildEditPlan({
      duration: 5,
      trimStart: 1,
      trimEnd: 2,
      speed: 1,
      removeSilence: false,
      silences: [],
      minSilence: 0.6,
      keepSilence: 0.2,
      words: [
        { text: 'a', start: 0.5, end: 0.8 },
        { text: 'b', start: 3.5, end: 4.2 },
      ],
    });
    expect(r.plan.keep[0].start).toBeLessThanOrEqual(0.5);
    expect(r.plan.keep.at(-1)!.end).toBeGreaterThanOrEqual(4.2);
    expect(r.warnings.length).toBe(2);
  });

  it('parses ffmpeg silencedetect output', () => {
    const s = parseSilences('[silencedetect @ x] silence_start: 1.5\n[silencedetect @ x] silence_end: 2.25 | silence_duration: 0.75\n[silencedetect] silence_start: 9', 10);
    expect(s).toEqual([{ start: 1.5, end: 2.25 }, { start: 9, end: 10 }]);
  });
});

describe('scene alignment', () => {
  const scenes = ['In 1991 India had fifteen days of reserves left.', 'The government pledged gold.', 'Follow for more.'];

  it('uses the first word of each scene from exact TTS timestamps', () => {
    const words = scenes.join(' ').split(' ').map((t, i) => ({ text: t, start: i * 0.4, end: i * 0.4 + 0.3 }));
    const t = sceneTimings(scenes, words, 20);
    expect(t[0].start).toBe(0);
    expect(t[1].start).toBeCloseTo(9 * 0.4, 3);
    expect(t[2].start).toBeCloseTo(13 * 0.4, 3);
    expect(t[2].end).toBe(20); // last scene runs to the end of the audio: nothing is cut off
    expect(t.every((x) => x.confidence === 1)).toBe(true);
  });

  it('tolerates transcription differences (numbers, spelling, missing words)', () => {
    const heard = 'in nineteen ninety one india had 15 days of reserve left the goverment pledged gold follow for more'.split(' ');
    const words = heard.map((t, i) => ({ text: t, start: 1 + i * 0.5, end: 1 + i * 0.5 + 0.4 }));
    const t = sceneTimings(scenes, words, 15);
    const govIndex = heard.indexOf('the');
    expect(t[1].start).toBeCloseTo(1 + govIndex * 0.5, 2);
    expect(t[2].start).toBeCloseTo(1 + heard.indexOf('follow') * 0.5, 2);
  });

  it('interpolates scenes that could not be matched, keeping order', () => {
    const t = sceneTimings(scenes, [], 12);
    expect(t[0].start).toBe(0);
    expect(t[1].start).toBeGreaterThan(0);
    expect(t[2].start).toBeGreaterThan(t[1].start);
    expect(t[2].end).toBe(12);
  });

  it('aligns tokens with insertions', () => {
    expect(alignTokens(['a', 'bb', 'ccc'], ['a', 'x', 'bb', 'ccc'])).toEqual([0, 2, 3]);
  });

  it('estimates word times inside speech regions only', () => {
    const w = estimateWords('one two three four', 10, [{ start: 4, end: 6 }]);
    expect(w).toHaveLength(4);
    for (const x of w) expect(x.start < 4 || x.start >= 6).toBe(true);
    expect(w.at(-1)!.end).toBeLessThanOrEqual(10);
  });
});
