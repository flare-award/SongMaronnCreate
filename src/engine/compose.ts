/**
 * Композитор: из анализа пения пользователя строит полную партитуру трека.
 *
 * Пение — главный источник музыкального материала:
 *  - мелодия переквантуется под итоговый BPM (ручной темп реально меняет грув);
 *  - профиль онсетов пения управляет паттернами кика, акцентами хэтов
 *    и синкопами 808 — ударные следуют за ритмом, который задал человек;
 *  - паузы между фразами заполняются филлами и перкуссией (call-and-response);
 *  - регистр и плотность пения выбирают тембры (palette) и интенсивность;
 *  - аккорды подбираются скорингом под ноты мелодии;
 *  - лид-партия играет саму мелодию пользователя (хуманизированную).
 *
 * Вариативность между генерациями:
 *  - палитра тембров (palette.ts) — свой кик/808/хэты/пэд/лид на каждый трек;
 *  - сетка хэтов выбирается на весь трек: восьмые / шестнадцатые / трэп / ТРИОЛИ;
 *  - кик-паттерны A/B с мутациями, дропаут-такт, статтеры 808;
 *  - интро и аутро строятся на самом ярком мотиве спетой мелодии.
 */
import type { MelodyAnalysis, QuantNote } from '../lib/analysis';
import { quantizeMelody } from '../lib/analysis';
import {
  chordByDegree, chordMelodyFit, MINOR_PROGRESSIONS, MAJOR_PROGRESSIONS,
  type Chord, type Key, snapToScale,
} from '../lib/theory';
import { mulberry32, pick, pickWeighted, chance, rand, type Rng } from '../lib/random';
import {
  applyMood, applyReferences, autoStyle, resolveStyleParams,
  type MoodId, type ReferenceId, type StyleId, type StyleParams,
} from './styles';
import { buildPalette, type MelodyProfile, type Palette } from './palette';

export interface GenOptions {
  style: StyleId;
  references: ReferenceId[];
  mood: MoodId;
  /** override BPM; undefined = авто */
  bpm?: number;
  seed: number;
}

export type InstrumentName =
  | 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'rim' | 'shaker'
  | 'bass808' | 'bassround' | 'bassreese'
  | 'pad' | 'pluckchord'
  | 'lead' | 'counter'
  | 'riser' | 'impact' | 'subdrop' | 'crackle';

export type TrackGroup = 'drums' | 'bass' | 'harmony' | 'lead' | 'fx';

export interface ScoreEvent {
  group: TrackGroup;
  instrument: InstrumentName;
  /** время в 16-х долях от начала трека (может быть дробным: роллы, триоли, свинг) */
  step: number;
  /** длительность в 16-х */
  steps: number;
  midi?: number;
  chordMidis?: number[];
  velocity: number;
  glide?: boolean;
}

export interface SectionInfo {
  name: 'intro' | 'verseA' | 'verseB' | 'verseA2' | 'outro';
  startBar: number;
  bars: number;
}

export type HatGrid = '8' | '16' | 'trap' | 'triplet';

export interface Score {
  bpm: number;
  key: Key;
  styleUsed: StyleId;
  params: StyleParams;
  palette: Palette;
  profile: MelodyProfile;
  hatGrid: HatGrid;
  loopBars: number;
  totalBars: number;
  durationSec: number;
  stepSec: number;
  events: ScoreEvent[];
  sections: SectionInfo[];
  kickSteps: number[];
  chordsPerBar: Chord[];
  seed: number;
}

const STEPS_PER_BAR = 16;

/* ----------------------- Профиль ритма пения ----------------------- */

export interface SingProfile {
  /** вес онсетов пения на каждом из 16 шагов такта (0..1) */
  onsetWeight: number[];
  /** шаги такта, где пение «молчит» во всех тактах лупа (паузы фраз) */
  gapSteps: Set<number>;
  /** средняя громкость пения по шагам такта 0..1 */
  energyByStep: number[];
}

export function buildSingProfile(melody: QuantNote[], loopBars: number): SingProfile {
  const onsetWeight = new Array(16).fill(0);
  const energyByStep = new Array(16).fill(0);
  for (const n of melody) {
    const s = n.step % STEPS_PER_BAR;
    onsetWeight[s] += 0.55 + n.velocity * 0.45;
    for (let k = 0; k < n.steps; k++) {
      energyByStep[(n.step + k) % STEPS_PER_BAR] += n.velocity;
    }
  }
  const maxW = Math.max(1e-6, ...onsetWeight);
  const maxE = Math.max(1e-6, ...energyByStep);
  const gapSteps = new Set<number>();
  const totalSteps = loopBars * STEPS_PER_BAR;
  const coveredAbs = new Set<number>();
  for (const n of melody) {
    for (let k = 0; k < n.steps; k++) coveredAbs.add((n.step + k) % totalSteps);
  }
  for (let s = 0; s < 16; s++) {
    let gapEverywhere = true;
    for (let bar = 0; bar < loopBars; bar++) {
      if (coveredAbs.has(bar * 16 + s)) { gapEverywhere = false; break; }
    }
    if (gapEverywhere) gapSteps.add(s);
  }
  return {
    onsetWeight: onsetWeight.map((w) => w / maxW),
    gapSteps,
    energyByStep: energyByStep.map((e) => e / maxE),
  };
}

/* ----------------------- Аккорды под мелодию ----------------------- */

export function chooseProgression(
  melody: QuantNote[],
  loopBars: number,
  key: Key,
  rng: Rng,
): Chord[] {
  const templates = key.mode === 'minor' ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS;
  const barPcWeights: Map<number, number>[] = Array.from({ length: loopBars }, () => new Map());
  for (const n of melody) {
    const bar = Math.floor(n.step / STEPS_PER_BAR) % loopBars;
    const pc = ((n.midi % 12) + 12) % 12;
    const w = n.steps * (0.5 + n.velocity * 0.5);
    barPcWeights[bar].set(pc, (barPcWeights[bar].get(pc) ?? 0) + w);
  }

  let best: Chord[] = [];
  let bestScore = -Infinity;
  const shuffled = [...templates].sort(() => rng() - 0.5);
  for (const tpl of shuffled) {
    const chords: Chord[] = [];
    for (let bar = 0; bar < loopBars; bar++) {
      const idx = loopBars <= 4 ? bar % tpl.length : Math.floor(bar / (loopBars / 4)) % tpl.length;
      chords.push(chordByDegree(key, tpl[idx]));
    }
    let score = 0;
    for (let bar = 0; bar < loopBars; bar++) {
      score += chordMelodyFit(chords[bar], barPcWeights[bar]);
    }
    score += rng() * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = chords;
    }
  }

  for (let bar = 0; bar < loopBars; bar++) {
    const fit = chordMelodyFit(best[bar], barPcWeights[bar]);
    if (fit < 0.3 && barPcWeights[bar].size > 0) {
      const all = (key.mode === 'minor' ? ['i', 'III', 'iv', 'v', 'VI', 'VII'] : ['I', 'ii', 'iii', 'IV', 'V', 'vi'])
        .map((d) => chordByDegree(key, d));
      let bestAlt = best[bar];
      let bestFit = fit;
      for (const c of all) {
        const f = chordMelodyFit(c, barPcWeights[bar]);
        if (f > bestFit + 0.15) {
          bestFit = f;
          bestAlt = c;
        }
      }
      best[bar] = bestAlt;
    }
  }
  return best;
}

/* ----------------------- Ударные ----------------------- */

interface DrumCtx {
  rng: Rng;
  p: StyleParams;
  sing: SingProfile;
  events: ScoreEvent[];
  kickSteps: number[];
}

function addDrum(ctx: DrumCtx, instrument: InstrumentName, step: number, velocity: number, steps = 1) {
  ctx.events.push({ group: 'drums', instrument, step, steps, velocity: Math.min(1, Math.max(0.05, velocity)) });
  if (instrument === 'kick') ctx.kickSteps.push(step);
}

/** Сетка хэтов на весь трек — одно из самых слышимых различий между генерациями. */
export function pickHatGrid(rng: Rng, p: StyleParams): HatGrid {
  const w: [HatGrid, number][] = p.halfTime
    ? [['trap', 3], ['16', 2], ['triplet', 1.8], ['8', 0.6]]
    : p.swing > 0.1
      ? [['8', 3], ['16', 1.6], ['triplet', 0.5]]
      : [['16', 3], ['8', 1.6], ['trap', 1]];
  return pickWeighted(rng, w);
}

/**
 * Паттерн кика: взвешенный сэмплинг кандидатов, где вес шага =
 * стилевой приор + онсеты пения. Ударные следуют ритму, который напел человек.
 */
export function makeKickPattern(rng: Rng, p: StyleParams, sing: SingProfile): number[] {
  if (!p.halfTime && p.kickDensity > 0.85) return [0, 4, 8, 12]; // four-on-the-floor

  const prior = new Array(16).fill(0.06);
  if (p.halfTime) {
    for (const [s, w] of [[0, 1], [3, 0.3], [6, 0.5], [7, 0.45], [10, 0.45], [11, 0.3], [13, 0.3], [14, 0.25]] as const) prior[s] = w;
  } else {
    for (const [s, w] of [[0, 1], [3, 0.3], [4, 0.4], [6, 0.45], [7, 0.3], [8, 0.5], [10, 0.5], [11, 0.3], [14, 0.3]] as const) prior[s] = w;
  }
  const snare = new Set(p.halfTime ? [8] : [4, 12]);

  const weights: [number, number][] = [];
  for (let s = 1; s < 16; s++) {
    if (snare.has(s)) continue;
    const w = prior[s] + sing.onsetWeight[s] * 1.6;
    if (w > 0.1) weights.push([s, w]);
  }

  const count = 1 + Math.round(p.kickDensity * 2 + rng() * 1.2);
  const chosen = new Set<number>([0]);
  let guard = 0;
  while (chosen.size < Math.min(count + 1, 5) && guard++ < 30 && weights.length) {
    const s = pickWeighted(rng, weights);
    if ([...chosen].some((c) => Math.abs(c - s) < 2)) continue;
    chosen.add(chance(rng, 0.22) ? s + 0.5 : s);
  }
  // двойной удар (к-к) — фирменный трэп-приём
  if (p.halfTime && chance(rng, 0.3)) {
    const arr = [...chosen].sort((a, b) => a - b);
    const last = arr[arr.length - 1];
    if (last < 14) chosen.add(last + 0.75);
  }
  return [...chosen].sort((a, b) => a - b);
}

function snareSteps(p: StyleParams): number[] {
  return p.halfTime ? [8] : [4, 12];
}

function hatBar(ctx: DrumCtx, barStep: number, grid: HatGrid, busy: boolean) {
  const { rng, p, sing } = ctx;
  const vel = (s: number, base: number) =>
    base + sing.onsetWeight[Math.floor(s) % 16] * 0.25 + rand(rng, -0.05, 0.08);
  const dens = Math.min(1, p.hatDensity + (busy ? 0.12 : 0));

  if (grid === 'triplet') {
    // триольные хэты — мгновенно узнаваемый современный трэп
    for (let i = 0; i < 12; i++) {
      const s = (i * 16) / 12;
      if (i % 3 === 0 || chance(rng, dens)) {
        addDrum(ctx, 'hat', barStep + s, vel(s, i % 3 === 0 ? 0.72 : 0.42));
      }
    }
  } else if (grid === '8') {
    for (let s = 0; s < 16; s += 2) {
      const sw = (s / 2) % 2 === 1 ? p.swing * 2 : 0;
      if (s % 4 === 0 || chance(rng, 0.9)) {
        addDrum(ctx, 'hat', barStep + s + sw, vel(s, s % 4 === 0 ? 0.7 : 0.48));
      }
    }
  } else if (grid === '16') {
    for (let s = 0; s < 16; s++) {
      const sw = s % 2 === 1 ? p.swing : 0;
      if (s % 4 === 0 || chance(rng, dens * 0.92)) {
        addDrum(ctx, 'hat', barStep + s + sw, vel(s, s % 4 === 0 ? 0.72 : s % 2 === 0 ? 0.5 : 0.36));
      }
    }
  } else {
    // trap: восьмые + случайные 16-е "подталкивания"
    for (let s = 0; s < 16; s += 2) {
      addDrum(ctx, 'hat', barStep + s, vel(s, s % 4 === 0 ? 0.7 : 0.48));
    }
    for (const s of [3, 7, 11, 15]) {
      if (chance(rng, dens * 0.45)) addDrum(ctx, 'hat', barStep + s, vel(s, 0.34));
    }
  }

  // роллы живут в паузах фраз пения
  if (grid !== 'triplet' && chance(rng, p.rollChance * (busy ? 1.2 : 0.8))) {
    const gapCand = [...sing.gapSteps].filter((s) => s >= 4);
    const at = gapCand.length ? pick(rng, gapCand) : 14;
    const divs = pick(rng, [3, 4, 6, 8]);
    const span = divs >= 6 ? 2 : 1.5;
    for (let d = 0; d < divs; d++) {
      addDrum(ctx, 'hat', barStep + at + (d * span) / divs, 0.3 + 0.5 * (d / divs));
    }
  }
  if (chance(rng, p.openHatChance)) {
    const cand = [6, 10, 14].filter((s) => sing.gapSteps.has(s));
    addDrum(ctx, 'openhat', barStep + (cand.length ? pick(rng, cand) : pick(rng, [6, 10, 14])), 0.6);
  }
}

function backbeat(ctx: DrumCtx, barStep: number) {
  const { rng, p } = ctx;
  const layered = p.energy > 0.6;
  for (const s of snareSteps(p)) {
    if (layered) {
      addDrum(ctx, 'clap', barStep + s, 0.92);
      addDrum(ctx, 'snare', barStep + s, 0.5); // слой: клэп + снейр = жирный бэкбит
    } else {
      addDrum(ctx, 'snare', barStep + s, 0.9);
    }
  }
  // гоуст-снейры — живость
  if (p.halfTime && chance(rng, p.energy * 0.45)) {
    addDrum(ctx, 'snare', barStep + pick(rng, [11, 13.5, 15]), 0.2);
  }
}

function percBar(ctx: DrumCtx, barStep: number) {
  const { rng, p, sing } = ctx;
  const gaps = [...sing.gapSteps].filter((s) => s > 1);
  if (chance(rng, p.percDensity)) {
    addDrum(ctx, 'rim', barStep + (gaps.length ? pick(rng, gaps) : pick(rng, [3, 5, 11, 13.5])), 0.5);
  }
  if (chance(rng, p.percDensity * 0.7)) {
    addDrum(ctx, 'shaker', barStep + pick(rng, [2, 6, 10, 14]), 0.4);
  }
}

function drumFill(ctx: DrumCtx, barStep: number) {
  const { rng, p } = ctx;
  const start = barStep + 12;
  const kind = pick(rng, ['snareroll', 'hatroll', 'stutter', 'cut'] as const);
  if (kind === 'snareroll') {
    const divs = pick(rng, [4, 6, 8]);
    for (let d = 0; d < divs; d++) {
      addDrum(ctx, 'snare', start + (d * 4) / divs, 0.35 + 0.5 * (d / divs));
    }
  } else if (kind === 'hatroll') {
    for (let d = 0; d < 8; d++) {
      addDrum(ctx, 'hat', start + d / 2, 0.4 + 0.5 * (d / 8));
    }
    if (p.halfTime) addDrum(ctx, 'snare', start + 3, 0.8);
  } else if (kind === 'stutter') {
    addDrum(ctx, 'kick', start + 0, 0.9);
    addDrum(ctx, 'kick', start + 1.5, 0.75);
    addDrum(ctx, 'snare', start + 3, 0.9);
  }
  // 'cut' — тишина перед дропом: ничего не добавляем, сам пропуск и есть филл
}

/* ----------------------- 808 / бас ----------------------- */

function bassInstrument(p: StyleParams): InstrumentName {
  return p.bassType === 'sub808' ? 'bass808' : p.bassType === 'reese' ? 'bassreese' : 'bassround';
}

function bassBar(
  events: ScoreEvent[],
  rng: Rng,
  p: StyleParams,
  sing: SingProfile,
  barStep: number,
  chord: Chord,
  nextChord: Chord,
  kickStepsInBar: number[],
) {
  const inst = bassInstrument(p);
  const rootMidi = 24 + ((chord.root + 12) % 12) + (chord.root >= 8 ? 0 : 12);
  const notes: { step: number; steps: number; midi: number; glide?: boolean }[] = [];

  const anchors = kickStepsInBar.length > 0 ? kickStepsInBar : [0, 8];
  for (let i = 0; i < anchors.length; i++) {
    const s = anchors[i];
    const nextS = i + 1 < anchors.length ? anchors[i + 1] : 16;
    // 808 в трэпе тянется до следующего удара — длинный жирный суб
    let len = p.halfTime ? Math.max(1.5, nextS - s - 0.25) : Math.min(nextS - s, p.bassBusy > 0.6 ? 6 : 10);
    len = Math.max(1.5, len);
    let midi = rootMidi;
    if (i > 0 && chance(rng, p.bassBusy * 0.35)) midi = rootMidi + pick(rng, [12, 7, 12]);
    if (i === anchors.length - 1 && chance(rng, 0.3)) {
      midi = 24 + ((nextChord.root + 12) % 12) + (nextChord.root >= 8 ? 0 : 12) + pick(rng, [0, 12]);
    }
    // статтер: одну ноту рубим на две короткие (к-к по басу)
    if (chance(rng, p.bassBusy * 0.22) && len >= 3.5) {
      notes.push({ step: barStep + s, steps: len - 1.5, midi, glide: false });
      notes.push({ step: barStep + s + len - 1.25, steps: 1.25, midi: midi + (chance(rng, 0.4) ? 12 : 0), glide: chance(rng, p.glideChance) });
    } else {
      notes.push({ step: barStep + s, steps: len, midi, glide: chance(rng, p.glideChance) });
    }
  }

  // синкопы 808 на сильных онсетах пения (где нет кика рядом) — бас "отвечает" голосу
  for (let s = 2; s < 16; s++) {
    if (sing.onsetWeight[s] > 0.55 && chance(rng, p.bassBusy * sing.onsetWeight[s] * 0.5)) {
      if (!anchors.some((a) => Math.abs(a - s) < 1.5) && !notes.some((n) => Math.abs(n.step - (barStep + s)) < 1.5)) {
        notes.push({ step: barStep + s, steps: 1.5, midi: rootMidi + pick(rng, [0, 0, 12]), glide: false });
      }
    }
  }
  for (const n of notes) {
    let midi = n.midi;
    while (midi > 59) midi -= 12; // суб-бас не вылезает из нижнего регистра
    events.push({ group: 'bass', instrument: inst, step: n.step, steps: n.steps, midi, velocity: 0.9, glide: n.glide });
  }
}

/* ----------------------- Гармония ----------------------- */

function chordVoicing(chord: Chord, center = 60): number[] {
  let root = 48 + ((chord.root + 12) % 12);
  while (root < center - 9) root += 12;
  while (root > center - 2) root -= 12;
  const tones = chord.intervals.map((i) => root + i);
  return [...tones, root + 12];
}

type PadRhythm = 'sustain' | 'stabs' | 'offbeat';

function harmonyBar(
  events: ScoreEvent[],
  rng: Rng,
  p: StyleParams,
  barStep: number,
  chord: Chord,
  withCounter: boolean,
  key: Key,
  padRhythm: PadRhythm,
  padCenter: number,
  sing: SingProfile,
) {
  if (p.padType !== 'none') {
    const voicing = chordVoicing(chord, padCenter);
    if (padRhythm === 'sustain') {
      events.push({ group: 'harmony', instrument: 'pad', step: barStep, steps: 16, chordMidis: voicing, velocity: 0.55 });
    } else if (padRhythm === 'stabs') {
      for (const s of [0, 7, 10]) {
        events.push({ group: 'harmony', instrument: 'pad', step: barStep + s, steps: s === 10 ? 5 : 3, chordMidis: voicing, velocity: s === 0 ? 0.6 : 0.45 });
      }
    } else {
      for (const s of [2, 6, 10, 14]) {
        events.push({ group: 'harmony', instrument: 'pad', step: barStep + s, steps: 2, chordMidis: voicing, velocity: 0.42 });
      }
    }
  }
  if (withCounter && p.counterMelody) {
    const tones = chordVoicing(chord, 72);
    const gapCand = [0, 2, 4, 6, 8, 10, 12, 14].filter((s) => sing.gapSteps.has(s));
    const pattern = gapCand.length >= 2 ? gapCand.slice(0, 4) : pick(rng, [[0, 6, 10], [2, 8, 14], [0, 4, 8, 12]]);
    for (const s of pattern) {
      if (chance(rng, 0.75)) {
        const midi = snapToScale(pick(rng, tones) + pick(rng, [0, 0, 12]), key);
        events.push({ group: 'harmony', instrument: 'pluckchord', step: barStep + s, steps: 2, midi, velocity: 0.32 + rng() * 0.2 });
      }
    }
  }
}

/* ----------------------- Лид (мелодия пользователя) ----------------------- */

function placeMelody(
  events: ScoreEvent[],
  melody: QuantNote[],
  barStart: number,
  loopBars: number,
  sectionBars: number,
  octaveShift: number,
  instrument: InstrumentName,
  velScale: number,
  rng: Rng,
  stepShift = 0,
) {
  const loopSteps = loopBars * STEPS_PER_BAR;
  const total = sectionBars * STEPS_PER_BAR;
  // хуманизация: микросдвиг и акцент фиксируются ЗА нотой — одинаковы во всех
  // повторах лупа (узнаваемость), но различны между нотами и генерациями
  const jitter = melody.map(() => rand(rng, -0.08, 0.08));
  const velJit = melody.map(() => rand(rng, 0.9, 1.06));
  for (let offset = 0; offset < total; offset += loopSteps) {
    for (let i = 0; i < melody.length; i++) {
      const n = melody[i];
      const st = n.step + offset + stepShift + jitter[i];
      if (st >= total || st < 0) continue;
      events.push({
        group: 'lead',
        instrument,
        step: barStart * STEPS_PER_BAR + st,
        steps: n.steps,
        midi: n.midi + octaveShift * 12,
        velocity: Math.min(1, (0.5 + n.velocity * 0.5) * velScale * velJit[i]),
      });
    }
  }
}

/** Самый выразительный такт мелодии — мотив для интро/аутро. */
export function extractMotif(melody: QuantNote[], loopBars: number): QuantNote[] {
  if (melody.length === 0) return [];
  let bestBar = 0;
  let bestScore = -1;
  for (let bar = 0; bar < loopBars; bar++) {
    const notes = melody.filter((n) => n.step >= bar * 16 && n.step < (bar + 1) * 16);
    const score = notes.reduce((a, n) => a + n.steps * (0.5 + n.velocity), 0) + notes.length * 0.5;
    if (score > bestScore) { bestScore = score; bestBar = bar; }
  }
  return melody
    .filter((n) => n.step >= bestBar * 16 && n.step < (bestBar + 1) * 16)
    .map((n) => ({ ...n, step: n.step - bestBar * 16, steps: Math.min(n.steps, 16 - (n.step - bestBar * 16)) }));
}

/* ----------------------- Главная функция ----------------------- */

/** Хэш мелодии: разное пение должно давать разные решения даже при равном seed. */
export function melodyFingerprint(melody: QuantNote[], bpm: number, medianMidi: number): number {
  let h = 2166136261 >>> 0;
  const mix = (v: number) => {
    h ^= (Math.round(v * 8) + 0x9e37) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  for (const n of melody) {
    mix(n.step); mix(n.steps); mix(n.midi); mix(n.velocity * 10);
  }
  mix(bpm); mix(medianMidi);
  return h >>> 0;
}

export function compose(analysis: MelodyAnalysis, opts: GenOptions): Score {
  // 1. Стиль
  const styleUsed: StyleId =
    opts.style === 'auto'
      ? autoStyle({ minor: analysis.key.mode === 'minor', density: analysis.density, bpm: analysis.bpm })
      : opts.style;
  let p = resolveStyleParams(styleUsed);
  p = applyReferences(p, opts.references);
  p = applyMood(p, opts.mood);

  // 2. Темп: детектированный, свёрнутый в диапазон стиля; override приоритетнее
  let bpm = opts.bpm ?? analysis.bpm;
  if (!opts.bpm) {
    while (bpm < p.bpmRange[0] - 8) bpm *= 2;
    while (bpm > p.bpmRange[1] + 8) bpm /= 2;
    bpm = Math.round(Math.max(p.bpmRange[0] - 8, Math.min(p.bpmRange[1] + 8, bpm)));
  }
  bpm = Math.round(Math.max(60, Math.min(200, bpm)));
  const key = analysis.key;

  // 3. Мелодия: переквантование под ИТОГОВЫЙ bpm
  let melody = analysis.quantized;
  let loopBars = analysis.loopBars;
  if (analysis.notes.length >= 2) {
    const q = quantizeMelody(analysis.notes, bpm, key);
    if (q.quantized.length >= 2) {
      melody = q.quantized;
      loopBars = q.loopBars;
    }
  }

  // 4. ГСЧ: seed подмешивается к отпечатку мелодии — другое пение означает
  //    другие тембры, другую сетку хэтов, другие паттерны, а не только другие ноты
  const rng = mulberry32((opts.seed ^ melodyFingerprint(melody, bpm, analysis.medianMidi)) >>> 0);

  // 5. Профили: ритм пения и общий характер
  const sing = buildSingProfile(melody, loopBars);
  const profile: MelodyProfile = {
    medianMidi: analysis.medianMidi,
    density: analysis.density,
    voicedRatio: analysis.voicedRatio,
  };

  // 6. Палитра тембров и сетка хэтов — свои для каждой генерации
  const palette = buildPalette(rng, p, profile);
  const hatGrid = pickHatGrid(rng, p);

  // 7. Прогрессия
  const chordsPerBar = chooseProgression(melody, loopBars, key, rng);

  // 8. Структура
  const verseBars = loopBars <= 4 ? loopBars * 2 : loopBars;
  const introBars = loopBars <= 2 ? 2 : 4;
  const outroBars = introBars;
  const sections: SectionInfo[] = [];
  let cursor = 0;
  const pushSection = (name: SectionInfo['name'], bars: number) => {
    sections.push({ name, startBar: cursor, bars });
    cursor += bars;
  };
  pushSection('intro', introBars);
  pushSection('verseA', verseBars);
  pushSection('verseB', verseBars);
  pushSection('verseA2', verseBars);
  pushSection('outro', outroBars);
  const totalBars = cursor;

  const events: ScoreEvent[] = [];
  const kickStepsAll: number[] = [];

  // октава лида
  let leadShift = p.leadOctave;
  const targetCenter = 72;
  const projected = analysis.medianMidi + leadShift * 12;
  if (projected < targetCenter - 14) leadShift += 1;
  if (projected > targetCenter + 10) leadShift -= 1;

  const chordAt = (bar: number) => chordsPerBar[bar % loopBars];

  // кик-паттерны A/B, ритм пэдов, мотив, вариации
  const kickA = makeKickPattern(rng, p, sing);
  const kickB = makeKickPattern(rng, p, sing);
  const padRhythm: PadRhythm =
    p.energy > 0.72 && chance(rng, 0.5) ? 'stabs'
    : p.swing > 0.1 && chance(rng, 0.45) ? 'offbeat'
    : analysis.density > 2.2 && chance(rng, 0.4) ? 'stabs'
    : 'sustain';
  const echoCounter = chance(rng, 0.5);
  const motif = extractMotif(melody, loopBars);
  // дропаут-такт в verseB: всё глохнет, остаются 808 и голос — switch-up
  const dropBarInB = verseBars > 2 ? 1 + Math.floor(rng() * (verseBars - 2)) : -1;

  for (const sec of sections) {
    const isIntro = sec.name === 'intro';
    const isOutro = sec.name === 'outro';
    const isB = sec.name === 'verseB';
    const isA2 = sec.name === 'verseA2';
    const full = !isIntro && !isOutro;

    if (full) {
      placeMelody(events, melody, sec.startBar, loopBars, sec.bars, leadShift, 'lead', 1, rng);
      if (isB || isA2) {
        if (echoCounter) {
          placeMelody(events, melody, sec.startBar, loopBars, sec.bars, leadShift + 1, 'counter', 0.3, rng, 2);
        } else if (chance(rng, 0.6)) {
          placeMelody(events, melody, sec.startBar, loopBars, sec.bars, leadShift + 1, 'counter', 0.35, rng);
        }
      }
    } else if (motif.length) {
      // интро/аутро: только мотив — трек "собирается" из главной фразы
      placeMelody(events, motif, sec.startBar, 1, sec.bars, leadShift, isIntro ? 'lead' : 'counter', isIntro ? 0.6 : 0.45, rng);
    }

    for (let b = 0; b < sec.bars; b++) {
      const bar = sec.startBar + b;
      const barStep = bar * STEPS_PER_BAR;
      const chord = chordAt(b);
      const next = chordAt(b + 1);
      const isDropBar = isB && b === dropBarInB;

      if ((!isOutro || b < sec.bars - 1) && !isDropBar) {
        harmonyBar(events, rng, p, barStep, chord, (isB || isA2) && full, key, isIntro || isOutro ? 'sustain' : padRhythm, palette.pad.voicingCenter, sing);
      }

      if (full) {
        const dctx: DrumCtx = { rng, p, sing, events, kickSteps: [] };
        let kicks = b % 2 === 0 ? kickA : chance(rng, 0.6) ? kickB : kickA;
        if (chance(rng, 0.18)) kicks = makeKickPattern(rng, p, sing);

        if (isDropBar) {
          // дропаут: только 808 — а потом всё возвращается
          bassBar(events, rng, p, sing, barStep, chord, next, kicks);
          continue;
        }

        for (const k of kicks) {
          const v = 0.88 + sing.energyByStep[Math.round(k) % 16] * 0.12;
          addDrum(dctx, 'kick', barStep + k, v);
        }
        backbeat(dctx, barStep);
        hatBar(dctx, barStep, hatGrid, isB);
        if (isB || isA2) percBar(dctx, barStep);
        if (b === sec.bars - 1) drumFill(dctx, barStep);
        kickStepsAll.push(...dctx.kickSteps);

        bassBar(events, rng, p, sing, barStep, chord, next, kicks);
      } else if (isOutro && b === 0) {
        const dctx: DrumCtx = { rng, p, sing, events, kickSteps: [] };
        for (const s of [0, 4, 8, 12]) addDrum(dctx, 'hat', barStep + s, 0.3);
      }
    }

    if (full || isOutro) {
      events.push({ group: 'fx', instrument: 'impact', step: sec.startBar * STEPS_PER_BAR, steps: 4, velocity: isOutro ? 0.4 : 0.6 });
    }
    if (full) {
      events.push({ group: 'fx', instrument: 'riser', step: (sec.startBar - 2) * STEPS_PER_BAR, steps: 32, velocity: 0.35 });
      events.push({ group: 'fx', instrument: 'subdrop', step: sec.startBar * STEPS_PER_BAR, steps: 8, velocity: 0.5 });
    }
  }

  if (p.crackle) {
    events.push({ group: 'fx', instrument: 'crackle', step: 0, steps: totalBars * STEPS_PER_BAR, velocity: 0.25 });
  }

  const stepSec = 60 / bpm / 4;
  const durationSec = totalBars * STEPS_PER_BAR * stepSec + 2.5;

  return {
    bpm, key, styleUsed, params: p, palette, profile, hatGrid, loopBars, totalBars, durationSec, stepSec,
    events, sections, kickSteps: kickStepsAll, chordsPerBar, seed: opts.seed,
  };
}
