/**
 * Музыкальная теория: ноты, гаммы, аккорды, определение тональности.
 * Чистые функции без зависимостей от Web Audio.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export type Mode = 'minor' | 'major';

export interface Key {
  tonic: number; // pitch class 0..11
  mode: Mode;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToName(midi: number): string {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const oct = Math.floor(Math.round(midi) / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

export function keyName(key: Key): string {
  return `${NOTE_NAMES[key.tonic]} ${key.mode === 'minor' ? 'minor' : 'major'}`;
}

/** Интервалы гамм от тоники. */
export const SCALES: Record<Mode, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10], // натуральный минор
  major: [0, 2, 4, 5, 7, 9, 11],
};

/** Все midi-ноты гаммы в диапазоне. */
export function scaleNotes(key: Key, lowMidi: number, highMidi: number): number[] {
  const set = new Set(SCALES[key.mode].map((i) => (i + key.tonic) % 12));
  const out: number[] = [];
  for (let m = Math.ceil(lowMidi); m <= Math.floor(highMidi); m++) {
    if (set.has(((m % 12) + 12) % 12)) out.push(m);
  }
  return out;
}

/** Ближайшая нота гаммы к midi (может быть дробным). */
export function snapToScale(midi: number, key: Key): number {
  const pcs = SCALES[key.mode].map((i) => (i + key.tonic) % 12);
  let best = Math.round(midi);
  let bestDist = Infinity;
  for (let d = -6; d <= 6; d++) {
    const cand = Math.round(midi) + d;
    const pc = ((cand % 12) + 12) % 12;
    if (!pcs.includes(pc)) continue;
    const dist = Math.abs(cand - midi);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return best;
}

export function inScale(midi: number, key: Key): boolean {
  const pc = (((Math.round(midi) % 12) + 12) % 12 - key.tonic + 12) % 12;
  return SCALES[key.mode].includes(pc);
}

/* ---------------- Тональность: алгоритм Крумхансл — Шмуклер ---------------- */

// Профили Krumhansl-Kessler
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (x[i] - mx) * (y[i] - my);
    dx += (x[i] - mx) ** 2;
    dy += (y[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}

/**
 * Определение тональности по гистограмме pitch classes (взвешенной длительностями).
 * Лёгкий приоритет минора — целевая стилистика (трэп/рэп) почти всегда минорная.
 */
export function detectKey(pcHistogram: number[]): { key: Key; confidence: number } {
  let best: Key = { tonic: 9, mode: 'minor' };
  let bestScore = -Infinity;
  let secondScore = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = Array.from({ length: 12 }, (_, i) => pcHistogram[(i + tonic) % 12]);
    const maj = correlation(rotated, MAJOR_PROFILE);
    const min = correlation(rotated, MINOR_PROFILE) * 1.03;
    for (const [mode, score] of [['major', maj], ['minor', min]] as const) {
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        best = { tonic, mode };
      } else if (score > secondScore) {
        secondScore = score;
      }
    }
  }
  const confidence = Math.max(0, Math.min(1, (bestScore - secondScore) * 2 + 0.3));
  return { key: best, confidence };
}

/* ---------------- Аккорды ---------------- */

export interface Chord {
  /** Ступень в римской нотации, для отладки/отображения */
  degree: string;
  /** pitch class корня */
  root: number;
  /** интервалы от корня */
  intervals: number[];
}

/** Диатонические аккорды для лада (трезвучия; для минора — самые употребимые). */
export function diatonicChords(key: Key): Chord[] {
  if (key.mode === 'minor') {
    const t = key.tonic;
    return [
      { degree: 'i', root: t, intervals: [0, 3, 7] },
      { degree: 'III', root: (t + 3) % 12, intervals: [0, 4, 7] },
      { degree: 'iv', root: (t + 5) % 12, intervals: [0, 3, 7] },
      { degree: 'v', root: (t + 7) % 12, intervals: [0, 3, 7] },
      { degree: 'VI', root: (t + 8) % 12, intervals: [0, 4, 7] },
      { degree: 'VII', root: (t + 10) % 12, intervals: [0, 4, 7] },
    ];
  }
  const t = key.tonic;
  return [
    { degree: 'I', root: t, intervals: [0, 4, 7] },
    { degree: 'ii', root: (t + 2) % 12, intervals: [0, 3, 7] },
    { degree: 'iii', root: (t + 4) % 12, intervals: [0, 3, 7] },
    { degree: 'IV', root: (t + 5) % 12, intervals: [0, 4, 7] },
    { degree: 'V', root: (t + 7) % 12, intervals: [0, 4, 7] },
    { degree: 'vi', root: (t + 9) % 12, intervals: [0, 3, 7] },
  ];
}

/** Типичные прогрессии (в ступенях diatonicChords) для минора и мажора. */
export const MINOR_PROGRESSIONS: string[][] = [
  ['i', 'VI', 'III', 'VII'],
  ['i', 'iv', 'VI', 'v'],
  ['i', 'VII', 'VI', 'VII'],
  ['i', 'v', 'VI', 'iv'],
  ['VI', 'VII', 'i', 'i'],
  ['i', 'VI', 'iv', 'v'],
  ['i', 'III', 'VII', 'VI'],
];

export const MAJOR_PROGRESSIONS: string[][] = [
  ['I', 'V', 'vi', 'IV'],
  ['I', 'vi', 'IV', 'V'],
  ['vi', 'IV', 'I', 'V'],
  ['I', 'IV', 'vi', 'V'],
];

export function chordByDegree(key: Key, degree: string): Chord {
  const found = diatonicChords(key).find((c) => c.degree === degree);
  if (!found) throw new Error(`Unknown degree ${degree}`);
  return found;
}

/** Насколько набор мелодических нот (pc, weight) ложится на аккорд. */
export function chordMelodyFit(chord: Chord, pcWeights: Map<number, number>): number {
  let fit = 0;
  let total = 0;
  const tones = chord.intervals.map((i) => (chord.root + i) % 12);
  for (const [pc, w] of pcWeights) {
    total += w;
    if (tones.includes(pc)) fit += w;
    else if (tones.some((t) => Math.min((pc - t + 12) % 12, (t - pc + 12) % 12) === 2)) fit += w * 0.25;
  }
  return total > 0 ? fit / total : 0.5;
}
