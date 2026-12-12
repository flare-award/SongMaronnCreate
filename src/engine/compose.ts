/**
 * Композитор: из анализа мелодии пользователя строит полную партитуру трека.
 *
 * Принципы:
 *  - лид-партия — это квантованная мелодия пользователя (узнаваемость);
 *  - аккорды подбираются под мелодию (скоринг прогрессий по попаданию нот);
 *  - ударные/808/пэды генерируются из стилевых шаблонов с seeded-вариациями;
 *  - структура: Intro → Verse A → Verse B → Verse A' → Outro, с филлами и райзерами.
 */
import type { MelodyAnalysis, QuantNote } from '../lib/analysis';
import {
  chordByDegree, chordMelodyFit, MINOR_PROGRESSIONS, MAJOR_PROGRESSIONS,
  type Chord, type Key, snapToScale,
} from '../lib/theory';
import { mulberry32, pick, chance, type Rng } from '../lib/random';
import {
  applyMood, applyReferences, autoStyle, resolveStyleParams,
  type MoodId, type ReferenceId, type StyleId, type StyleParams,
} from './styles';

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
  /** время в 16-х долях от начала трека (может быть дробным: роллы, свинг) */
  step: number;
  /** длительность в 16-х */
  steps: number;
  midi?: number;
  /** midi-ноты аккорда */
  chordMidis?: number[];
  velocity: number;
  /** глайд к следующей ноте (808) */
  glide?: boolean;
}

export interface SectionInfo {
  name: 'intro' | 'verseA' | 'verseB' | 'verseA2' | 'outro';
  startBar: number;
  bars: number;
}

export interface Score {
  bpm: number;
  key: Key;
  styleUsed: StyleId;
  params: StyleParams;
  loopBars: number;
  totalBars: number;
  durationSec: number;
  stepSec: number;
  events: ScoreEvent[];
  sections: SectionInfo[];
  /** шаги киков — для сайдчейн-дакинга */
  kickSteps: number[];
  chordsPerBar: Chord[];
  seed: number;
}

const STEPS_PER_BAR = 16;

/* ----------------------- Аккорды под мелодию ----------------------- */

export function chooseProgression(
  melody: QuantNote[],
  loopBars: number,
  key: Key,
  rng: Rng,
): Chord[] {
  const templates = key.mode === 'minor' ? MINOR_PROGRESSIONS : MAJOR_PROGRESSIONS;
  // веса мелодических нот по тактам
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
    // растягиваем шаблон на loopBars (шаблон из 4 аккордов)
    const chords: Chord[] = [];
    for (let bar = 0; bar < loopBars; bar++) {
      const idx = loopBars <= 4 ? bar % tpl.length : Math.floor(bar / (loopBars / 4)) % tpl.length;
      chords.push(chordByDegree(key, tpl[idx]));
    }
    let score = 0;
    for (let bar = 0; bar < loopBars; bar++) {
      score += chordMelodyFit(chords[bar], barPcWeights[bar]);
    }
    score += rng() * 0.15; // лёгкая вариативность между генерациями
    if (score > bestScore) {
      bestScore = score;
      best = chords;
    }
  }

  // точечные замены: если аккорд совсем не подходит мелодии такта — подставим лучший диатонический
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
  events: ScoreEvent[];
  kickSteps: number[];
}

function addDrum(ctx: DrumCtx, instrument: InstrumentName, step: number, velocity: number, steps = 1) {
  ctx.events.push({ group: 'drums', instrument, step, steps, velocity });
  if (instrument === 'kick') ctx.kickSteps.push(step);
}

/** Паттерн кика на 1 такт (16 шагов). Половина паттернов — переиспользуется, половина — вариация. */
function kickPattern(rng: Rng, p: StyleParams): number[] {
  if (!p.halfTime && p.kickDensity > 0.85) {
    return [0, 4, 8, 12]; // four-on-the-floor (electronic)
  }
  const base: number[][] = p.halfTime
    ? [
        [0, 7], [0, 6, 10], [0, 7, 10], [0, 3, 6], [0, 8.5, 11], [0, 6], [0, 10, 13],
      ]
    : [
        [0, 7, 10], [0, 4, 10], [0, 6, 8], [0, 3, 8, 11], [0, 10],
      ];
  const pat = [...pick(rng, base)];
  if (chance(rng, p.kickDensity * 0.5)) pat.push(pick(rng, [13, 14, 3.5, 11]));
  return [...new Set(pat)].sort((a, b) => a - b);
}

function snareSteps(p: StyleParams): number[] {
  return p.halfTime ? [8] : [4, 12];
}

function hatBar(ctx: DrumCtx, barStep: number, variant: number) {
  const { rng, p } = ctx;
  const swing = p.swing;
  for (let s = 0; s < 16; s++) {
    const isOff = s % 2 === 1;
    const density = p.hatDensity + (variant === 1 ? 0.12 : 0);
    const prob = isOff ? density * 0.55 : density * 1.05;
    if (s % 4 === 0 || chance(rng, prob)) {
      const sw = isOff ? swing : 0;
      const vel = (s % 4 === 0 ? 0.85 : 0.5) + rng() * 0.15;
      // роллы: 32-е или триоли
      if (chance(rng, p.rollChance * 0.25) && s >= 4) {
        const divs = pick(rng, [2, 3, 4]);
        for (let d = 0; d < divs; d++) {
          addDrum(ctx, 'hat', barStep + s + sw + d / divs, vel * (0.5 + 0.5 * (d / divs)));
        }
      } else {
        addDrum(ctx, 'hat', barStep + s + sw, vel);
      }
    }
  }
  if (chance(rng, p.openHatChance)) {
    addDrum(ctx, 'openhat', barStep + pick(rng, [6, 10, 14]), 0.7);
  }
}

function percBar(ctx: DrumCtx, barStep: number) {
  const { rng, p } = ctx;
  if (chance(rng, p.percDensity)) addDrum(ctx, 'rim', barStep + pick(rng, [3, 5, 11, 13.5]), 0.5);
  if (chance(rng, p.percDensity * 0.7)) addDrum(ctx, 'shaker', barStep + pick(rng, [2, 6, 10, 14]), 0.4);
}

function drumFill(ctx: DrumCtx, barStep: number) {
  const { rng, p } = ctx;
  // филл в последней половине такта: снейр-ролл или хэт-ролл
  const start = barStep + 12;
  if (chance(rng, 0.5)) {
    const divs = pick(rng, [4, 6, 8]);
    for (let d = 0; d < divs; d++) {
      addDrum(ctx, 'snare', start + (d * 4) / divs, 0.35 + 0.5 * (d / divs));
    }
  } else {
    for (let d = 0; d < 8; d++) {
      addDrum(ctx, 'hat', start + d / 2, 0.4 + 0.5 * (d / 8));
    }
    if (p.halfTime) addDrum(ctx, 'snare', start + 3, 0.8);
  }
}

/* ----------------------- 808 / бас ----------------------- */

function bassInstrument(p: StyleParams): InstrumentName {
  return p.bassType === 'sub808' ? 'bass808' : p.bassType === 'reese' ? 'bassreese' : 'bassround';
}

function bassBar(
  events: ScoreEvent[],
  rng: Rng,
  p: StyleParams,
  barStep: number,
  chord: Chord,
  nextChord: Chord,
  kickStepsInBar: number[],
) {
  const inst = bassInstrument(p);
  const rootMidi = 24 + ((chord.root - 0 + 12) % 12) + (chord.root >= 8 ? 0 : 12); // диапазон ~C1..B1
  const notes: { step: number; steps: number; midi: number; glide?: boolean }[] = [];

  // базовые ноты — на киках (трэп-подход: 808 клеится к кику)
  const anchors = kickStepsInBar.length > 0 ? kickStepsInBar : [0, 8];
  for (let i = 0; i < anchors.length; i++) {
    const s = anchors[i];
    const nextS = i + 1 < anchors.length ? anchors[i + 1] : 16;
    let len = Math.min(nextS - s, p.bassBusy > 0.6 ? 6 : 10);
    len = Math.max(1.5, len);
    let midi = rootMidi;
    // вариации: октава вверх, квинта, подход к следующему аккорду
    if (i > 0 && chance(rng, p.bassBusy * 0.35)) midi = rootMidi + pick(rng, [12, 7, 12]);
    if (i === anchors.length - 1 && chance(rng, 0.3)) {
      midi = 24 + ((nextChord.root + 12) % 12) + (nextChord.root >= 8 ? 0 : 12) + pick(rng, [0, 12]);
    }
    notes.push({ step: barStep + s, steps: len, midi, glide: chance(rng, p.glideChance) });
  }
  // дополнительные синкопы при высокой подвижности
  if (chance(rng, p.bassBusy * 0.5)) {
    const s = pick(rng, [3.5, 11, 13.5]);
    if (!anchors.some((a) => Math.abs(a - s) < 1.5)) {
      notes.push({ step: barStep + s, steps: 1.5, midi: rootMidi + pick(rng, [0, 12]), glide: false });
    }
  }
  for (const n of notes) {
    events.push({ group: 'bass', instrument: inst, step: n.step, steps: n.steps, midi: n.midi, velocity: 0.9, glide: n.glide });
  }
}

/* ----------------------- Гармония ----------------------- */

function chordVoicing(chord: Chord, center = 60): number[] {
  // корень ближе к центру, трезвучие + октавное удвоение корня
  let root = 48 + ((chord.root + 12) % 12);
  while (root < center - 9) root += 12;
  while (root > center - 2) root -= 12;
  const tones = chord.intervals.map((i) => root + i);
  return [...tones, root + 12];
}

function harmonyBar(
  events: ScoreEvent[],
  rng: Rng,
  p: StyleParams,
  barStep: number,
  chord: Chord,
  withCounter: boolean,
  key: Key,
) {
  if (p.padType !== 'none') {
    events.push({
      group: 'harmony', instrument: 'pad', step: barStep, steps: 16,
      chordMidis: chordVoicing(chord), velocity: 0.55,
    });
  }
  if (withCounter && p.counterMelody) {
    // арп из тонов аккорда, разреженный
    const tones = chordVoicing(chord, 72);
    const pattern = pick(rng, [[0, 6, 10], [2, 8, 14], [0, 4, 8, 12], [0, 10]]);
    for (const s of pattern) {
      if (chance(rng, 0.8)) {
        const midi = snapToScale(pick(rng, tones) + pick(rng, [0, 0, 12]), key);
        events.push({ group: 'harmony', instrument: 'pluckchord', step: barStep + s, steps: 2, midi, velocity: 0.35 + rng() * 0.2 });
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
) {
  const loopSteps = loopBars * STEPS_PER_BAR;
  const total = sectionBars * STEPS_PER_BAR;
  for (let offset = 0; offset < total; offset += loopSteps) {
    for (const n of melody) {
      if (n.step + offset >= total) continue;
      events.push({
        group: instrument === 'counter' ? 'harmony' : 'lead',
        instrument,
        step: barStart * STEPS_PER_BAR + offset + n.step,
        steps: n.steps,
        midi: n.midi + octaveShift * 12,
        velocity: Math.min(1, (0.5 + n.velocity * 0.5) * velScale),
      });
    }
  }
}

/* ----------------------- Главная функция ----------------------- */

export function compose(analysis: MelodyAnalysis, opts: GenOptions): Score {
  const rng = mulberry32(opts.seed);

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

  // 3. Мелодия: если темп изменился относительно анализа — перегенерируем квантование уже сделано в analysis
  const melody = analysis.quantized;
  const loopBars = analysis.loopBars;
  const key = analysis.key;

  // 4. Прогрессия
  const chordsPerBar = chooseProgression(melody, loopBars, key, rng);

  // 5. Структура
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

  // октава лида: держим мелодию в удобном регистре + стилевой сдвиг
  let leadShift = p.leadOctave;
  const targetCenter = 72; // C5 — читаемый регистр лида
  const projected = analysis.medianMidi + leadShift * 12;
  if (projected < targetCenter - 14) leadShift += 1;
  if (projected > targetCenter + 10) leadShift -= 1;

  const chordAt = (bar: number) => chordsPerBar[bar % loopBars];

  for (const sec of sections) {
    const isIntro = sec.name === 'intro';
    const isOutro = sec.name === 'outro';
    const isB = sec.name === 'verseB';
    const isA2 = sec.name === 'verseA2';
    const full = !isIntro && !isOutro;

    // Лид — мелодия пользователя (кроме интро: там приглушённая версия без ударных)
    if (!isOutro) {
      placeMelody(events, melody, sec.startBar, loopBars, sec.bars, leadShift, 'lead', isIntro ? 0.7 : 1);
      if (isB || isA2) {
        // октавное удвоение для подъёма
        if (chance(rng, 0.6)) {
          placeMelody(events, melody, sec.startBar, loopBars, sec.bars, leadShift + 1, 'counter', 0.35);
        }
      }
    }

    for (let b = 0; b < sec.bars; b++) {
      const bar = sec.startBar + b;
      const barStep = bar * STEPS_PER_BAR;
      const chord = chordAt(b);
      const next = chordAt(b + 1);

      // Гармония: пэды всегда (кроме пустого outro-хвоста), контрапункт в B/A2
      if (!isOutro || b < sec.bars - 1) {
        harmonyBar(events, rng, p, barStep, chord, (isB || isA2) && full, key);
      }

      // Ударные и бас — только в полных секциях (+ лёгкие хэты в outro)
      if (full) {
        const dctx: DrumCtx = { rng, p, events, kickSteps: [] };
        const kicks = kickPattern(rng, p);
        for (const k of kicks) addDrum(dctx, 'kick', barStep + k, 0.95);
        for (const s of snareSteps(p)) addDrum(dctx, p.energy > 0.6 ? 'clap' : 'snare', barStep + s, 0.9);
        hatBar(dctx, barStep, isB ? 1 : 0);
        if (isB || isA2) percBar(dctx, barStep);
        const lastBarOfSection = b === sec.bars - 1;
        if (lastBarOfSection) drumFill(dctx, barStep);
        kickStepsAll.push(...dctx.kickSteps);

        bassBar(events, rng, p, barStep, chord, next, kicks);
      } else if (isOutro && b === 0) {
        // мягкий хвост: редкие хэты
        for (const s of [0, 4, 8, 12]) addDrum({ rng, p, events, kickSteps: [] }, 'hat', barStep + s, 0.3);
      }
    }

    // Переходы: райзер в последнем такте перед полной секцией, импакт на первой доле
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
  const durationSec = totalBars * STEPS_PER_BAR * stepSec + 2.5; // хвост на реверб/затухание

  return {
    bpm, key, styleUsed, params: p, loopBars, totalBars, durationSec, stepSec,
    events, sections, kickSteps: kickStepsAll, chordsPerBar, seed: opts.seed,
  };
}
