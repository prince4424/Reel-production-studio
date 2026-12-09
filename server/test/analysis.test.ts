import { describe, it, expect } from 'vitest';
import { splitSentences, normalizeForCompare } from '../src/lib/text.js';
import { ruleBasedAnalysis, scriptUnits, dialoguesFromStarts } from '../src/services/analysis.js';

const HINDI = `क्या आप जानते हैं कि 1991 में भारत के पास सिर्फ 15 दिन का विदेशी मुद्रा भंडार बचा था? यह सच है।
सरकार ने 47 टन सोना गिरवी रखा। लेकिन इसी संकट ने भारत की अर्थव्यवस्था को हमेशा के लिए बदल दिया, और उदारीकरण की शुरुआत हुई।
ऐसी ही कहानियों के लिए फॉलो करें।`;

const ENGLISH = `In 1991, India had just 15 days of foreign reserves left. Dr. Manmohan Singh had a plan worth 3.5 billion dollars!
But nobody believed it would work... Within a decade, everything changed, and the economy grew faster than anyone expected, because reforms opened markets, invited investment and rewarded exports across the country.
Follow for more stories like this.`;

describe('sentence splitting', () => {
  it('splits Hindi on danda and question marks without changing text', () => {
    const units = splitSentences(HINDI);
    expect(units.map((u) => u.text)).toEqual([
      'क्या आप जानते हैं कि 1991 में भारत के पास सिर्फ 15 दिन का विदेशी मुद्रा भंडार बचा था?',
      'यह सच है।',
      'सरकार ने 47 टन सोना गिरवी रखा।',
      'लेकिन इसी संकट ने भारत की अर्थव्यवस्था को हमेशा के लिए बदल दिया, और उदारीकरण की शुरुआत हुई।',
      'ऐसी ही कहानियों के लिए फॉलो करें।',
    ]);
    for (const u of units) expect(HINDI.slice(u.start, u.end)).toBe(u.text);
  });

  it('does not split on decimals or abbreviations', () => {
    const texts = splitSentences(ENGLISH).map((u) => u.text);
    expect(texts[1]).toBe('Dr. Manmohan Singh had a plan worth 3.5 billion dollars!');
    expect(texts[2]).toBe('But nobody believed it would work...');
  });
});

describe('rule-based analysis', () => {
  for (const [name, script] of [['Hindi', HINDI], ['English', ENGLISH]] as const) {
    it(`keeps every word of the ${name} script, in order`, () => {
      const r = ruleBasedAnalysis(script, { wordsPerSecond: 2.6, style: 'cinematic' });
      expect(r.scenes.length).toBeGreaterThan(1);
      expect(normalizeForCompare(r.scenes.map((s) => s.dialogue).join(' '))).toBe(normalizeForCompare(script));
      expect(r.scenes[0].section).toBe('hook');
      expect(r.scenes.at(-1)!.section).toBe('cta');
      for (const s of r.scenes) {
        expect(s.imagePrompt.length).toBeGreaterThan(20);
        expect(s.estDuration).toBeGreaterThan(0);
      }
    });
  }

  it('splits very long sentences into shorter scenes without losing words', () => {
    const units = scriptUnits(ENGLISH);
    const long = units.filter((u) => u.text.startsWith('Within a decade') || u.text.startsWith('because'));
    expect(long.length).toBeGreaterThan(1);
  });
});

describe('AI boundaries are sanitised', () => {
  it('covers all units even if the model skips or repeats indexes', () => {
    const units = scriptUnits(ENGLISH);
    const dialogues = dialoguesFromStarts(ENGLISH, units, [3, 1, 3, 99, -2]);
    expect(normalizeForCompare(dialogues.join(' '))).toBe(normalizeForCompare(ENGLISH));
    expect(dialogues.length).toBe(3);
  });
});
