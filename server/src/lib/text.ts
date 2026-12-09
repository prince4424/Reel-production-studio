/**
 * Text utilities for Hindi / English / Hinglish scripts.
 * Units keep exact character offsets into the original script so scene dialogue is
 * always a verbatim slice of what the user wrote.
 */

export interface TextUnit {
  index: number;
  start: number;
  end: number;
  text: string;
}

const ABBREVIATIONS = /(?:^|\s)(?:mr|mrs|ms|dr|st|vs|rs|no|sr|jr|etc|e\.g|i\.e|approx|inc|ltd|co)\.$/i;

/** Splits into sentences: . ! ? । ॥ … and blank lines. Never alters characters. */
export function splitSentences(script: string): TextUnit[] {
  const units: TextUnit[] = [];
  let start = 0;
  const push = (end: number) => {
    const raw = script.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text) units.push({ index: units.length, start: start + lead, end: start + lead + text.length, text });
    start = end;
  };
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (ch === '\n') {
      // A line break ends a unit (scripts are usually written line by line)
      push(i + 1);
      continue;
    }
    if (/[.!?।॥…]/.test(ch)) {
      // Consume runs like "?!" or "..." and closing quotes/brackets
      let j = i + 1;
      while (j < script.length && /[.!?।॥…"'”’)\]]/.test(script[j])) j++;
      const next = script[j];
      if (ch === '.' && /\d/.test(script[i - 1] ?? '') && /\d/.test(next ?? '')) continue; // 3.5
      if (ch === '.' && ABBREVIATIONS.test(script.slice(Math.max(0, i - 8), i + 1))) continue;
      if (next === undefined || /\s/.test(next)) {
        push(j);
        i = j - 1;
      }
    }
  }
  push(script.length);
  return units;
}

/** Splits very long sentences at commas/clauses so scenes stay short. Offsets preserved. */
export function splitLongUnits(units: TextUnit[], maxWords = 22): TextUnit[] {
  const out: TextUnit[] = [];
  for (const u of units) {
    if (wordCount(u.text) <= maxWords) {
      out.push(u);
      continue;
    }
    const parts: { s: number; e: number }[] = [];
    let s = 0;
    const re = /[,;:–—]\s+|\s(?=(?:and|but|so|because|lekin|par|aur|kyunki|लेकिन|और|क्योंकि|पर)\s)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(u.text))) {
      const cut = m.index + m[0].length;
      if (wordCount(u.text.slice(s, cut)) >= 6 && wordCount(u.text.slice(cut)) >= 4) {
        parts.push({ s, e: cut });
        s = cut;
      }
    }
    parts.push({ s, e: u.text.length });
    for (const p of parts) {
      const raw = u.text.slice(p.s, p.e);
      const lead = raw.length - raw.trimStart().length;
      const text = raw.trim();
      if (text) out.push({ index: 0, start: u.start + p.s + lead, end: u.start + p.s + lead + text.length, text });
    }
  }
  return out.map((u, i) => ({ ...u, index: i }));
}

export function wordCount(t: string) {
  const s = t.trim();
  return s ? s.split(/\s+/).length : 0;
}

/** Lowercased letters/digits only, for comparing words across transcripts. */
export function normWord(w: string) {
  return w
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\p{M}]/gu, '');
}

export function normalizeForCompare(t: string) {
  return t
    .split(/\s+/)
    .map(normWord)
    .filter(Boolean)
    .join(' ');
}

export function hasDevanagari(t: string) {
  return /[ऀ-ॿ]/.test(t);
}
