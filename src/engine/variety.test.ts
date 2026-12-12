/**
 * Тесты вариативности генерации: тембры и ритм должны зависеть от seed,
 * стиля и — главное — от пения пользователя (онсеты, регистр, темп).
 */
import { describe, expect, it } from 'vitest';
import { buildSingProfile, compose, makeKickPattern } from './compose';
import { buildPalette } from './palette';
import type { MelodyAnalysis, MelodyNote, QuantNote } from '../lib/analysis';
import { mulberry32 } from '../lib/random';
import { resolveStyleParams } from './styles';

function baseAnalysis(overrides: Partial<MelodyAnalysis> = {}): MelodyAnalysis {
  return {
    sampleRate: 16000,
    durationSec: 8,
    notes: [],
    bpm: 140,
    bpmConfidence: 0.8,
    key: { tonic: 9, mode: 'minor' },
    keyConfidence: 0.7,
    quantized: [
      { step: 0, steps: 4, midi: 69, velocity: 0.8 },
      { step: 8, steps: 4, midi: 72, velocity: 0.7 },
      { step: 16, steps: 4, midi: 71, velocity: 0.8 },
      { step: 24, steps: 6, midi: 64, velocity: 0.6 },
      { step: 32, steps: 4, midi: 69, velocity: 0.8 },
      { step: 40, steps: 4, midi: 72, velocity: 0.7 },
      { step: 48, steps: 8, midi: 76, velocity: 0.9 },
    ],
    loopBars: 4,
    medianMidi: 71,
    density: 1.2,
    rangeSemitones: 12,
    voicedRatio: 0.7,
    ...overrides,
  };
}

describe('палитра тембров', () => {
  it('разные seed → разные тембры кика/808/хэтов', () => {
    const p = resolveStyleParams('ru-trap');
    const profile = { medianMidi: 64, density: 1.5, voicedRatio: 0.7 };
    const a = buildPalette(mulberry32(1), p, profile);
    const b = buildPalette(mulberry32(999), p, profile);
    expect(a.kick.f1).not.toBe(b.kick.f1);
    expect(a.bass.sat).not.toBe(b.bass.sat);
    expect(a.hat.hpf).not.toBe(b.hat.hpf);
    expect(a.hatSeed).not.toBe(b.hatSeed);
  });

  it('лид-тембр выбирается из пула: на множестве seed встречается больше одного типа', () => {
    const p = resolveStyleParams('ru-trap');
    const profile = { medianMidi: 64, density: 1.5, voicedRatio: 0.7 };
    const flavors = new Set<string>();
    for (let s = 0; s < 40; s++) {
      flavors.add(buildPalette(mulberry32(s * 7 + 1), p, profile).lead.flavor);
    }
    expect(flavors.size).toBeGreaterThan(1);
  });

  it('регистр пения влияет на яркость: низкий голос темнее высокого', () => {
    const p = resolveStyleParams('ru-trap');
    const low = buildPalette(mulberry32(5), p, { medianMidi: 45, density: 1.5, voicedRatio: 0.7 });
    const high = buildPalette(mulberry32(5), p, { medianMidi: 84, density: 1.5, voicedRatio: 0.7 });
    expect(high.hat.hpf).toBeGreaterThan(low.hat.hpf);
    expect(high.pad.cutoff).toBeGreaterThan(low.pad.cutoff);
  });

  it('каждая генерация несёт палитру в Score', () => {
    const s1 = compose(baseAnalysis(), { style: 'ru-trap', references: [], mood: 'auto', seed: 11 });
    const s2 = compose(baseAnalysis(), { style: 'ru-trap', references: [], mood: 'auto', seed: 12 });
    expect(s1.palette).toBeDefined();
    expect(JSON.stringify(s1.palette)).not.toBe(JSON.stringify(s2.palette));
  });
});

describe('пение меняет не только ноты, но и сам саунд', () => {
  it('одинаковый seed + разное пение → разные тембры/сетка (fingerprint подмешан в ГСЧ)', () => {
    const lowSlow = baseAnalysis({
      medianMidi: 50,
      quantized: [
        { step: 0, steps: 6, midi: 50, velocity: 0.7 },
        { step: 16, steps: 6, midi: 53, velocity: 0.6 },
        { step: 32, steps: 8, midi: 48, velocity: 0.7 },
        { step: 48, steps: 10, midi: 50, velocity: 0.8 },
      ],
    });
    const highFast = baseAnalysis({
      medianMidi: 76,
      quantized: [
        { step: 0, steps: 2, midi: 76, velocity: 0.9 },
        { step: 3, steps: 2, midi: 79, velocity: 0.8 },
        { step: 6, steps: 2, midi: 76, velocity: 0.9 },
        { step: 10, steps: 3, midi: 81, velocity: 0.9 },
        { step: 16, steps: 2, midi: 79, velocity: 0.8 },
        { step: 20, steps: 2, midi: 76, velocity: 0.7 },
        { step: 26, steps: 4, midi: 74, velocity: 0.9 },
        { step: 36, steps: 3, midi: 76, velocity: 0.8 },
        { step: 44, steps: 4, midi: 72, velocity: 0.7 },
        { step: 52, steps: 6, midi: 76, velocity: 0.9 },
      ],
    });
    const opts = { style: 'ru-trap' as const, references: [], mood: 'auto' as const, seed: 77 };
    const a = compose(lowSlow, opts);
    const b = compose(highFast, opts);
    // палитры обязаны отличаться целиком (а не только мелодия)
    expect(JSON.stringify(a.palette)).not.toBe(JSON.stringify(b.palette));
    // и ударные паттерны тоже
    const drumsA = a.events.filter((e) => e.group === 'drums').map((e) => `${e.instrument}@${e.step % 64}`).join('|');
    const drumsB = b.events.filter((e) => e.group === 'drums').map((e) => `${e.instrument}@${e.step % 64}`).join('|');
    expect(drumsA).not.toBe(drumsB);
  });

  it('при этом одинаковое пение + одинаковый seed остаются детерминированными', () => {
    const opts = { style: 'ru-trap' as const, references: [], mood: 'auto' as const, seed: 77 };
    const s1 = compose(baseAnalysis(), opts);
    const s2 = compose(baseAnalysis(), opts);
    expect(JSON.stringify(s1.events)).toBe(JSON.stringify(s2.events));
    expect(JSON.stringify(s1.palette)).toBe(JSON.stringify(s2.palette));
  });
});

describe('ритм пения управляет ударными', () => {
  it('buildSingProfile находит онсеты и паузы', () => {
    const melody: QuantNote[] = [
      { step: 0, steps: 2, midi: 69, velocity: 0.9 },
      { step: 16, steps: 2, midi: 69, velocity: 0.9 },
      { step: 32, steps: 2, midi: 69, velocity: 0.9 },
      { step: 48, steps: 2, midi: 69, velocity: 0.9 },
    ];
    const prof = buildSingProfile(melody, 4);
    expect(prof.onsetWeight[0]).toBeCloseTo(1, 5);
    expect(prof.onsetWeight[8]).toBe(0);
    expect(prof.gapSteps.has(8)).toBe(true);
    expect(prof.gapSteps.has(0)).toBe(false);
  });

  it('кик статистически чаще попадает на шаги с онсетами пения', () => {
    const p = resolveStyleParams('ru-trap');
    const onSix: QuantNote[] = [
      { step: 0, steps: 2, midi: 69, velocity: 0.9 },
      { step: 6, steps: 2, midi: 71, velocity: 0.9 },
    ];
    const onEleven: QuantNote[] = [
      { step: 0, steps: 2, midi: 69, velocity: 0.9 },
      { step: 11, steps: 2, midi: 71, velocity: 0.9 },
    ];
    const profA = buildSingProfile(onSix, 1);
    const profB = buildSingProfile(onEleven, 1);
    let hitsSixWithA = 0;
    let hitsSixWithB = 0;
    for (let s = 0; s < 120; s++) {
      const near6 = (ks: number[]) => ks.some((k) => Math.abs(k - 6) <= 0.5);
      if (near6(makeKickPattern(mulberry32(s + 1), p, profA))) hitsSixWithA++;
      if (near6(makeKickPattern(mulberry32(s + 1), p, profB))) hitsSixWithB++;
    }
    expect(hitsSixWithA).toBeGreaterThan(hitsSixWithB);
  });

  it('разные seed дают разные кик-паттерны', () => {
    const p = resolveStyleParams('ru-trap');
    const prof = buildSingProfile(baseAnalysis().quantized, 4);
    const patterns = new Set<string>();
    for (let s = 0; s < 30; s++) {
      patterns.add(makeKickPattern(mulberry32(s * 13 + 5), p, prof).join(','));
    }
    expect(patterns.size).toBeGreaterThan(5);
  });
});

describe('темп реально меняет грув', () => {
  it('ручной BPM переквантует мелодию из сырых нот', () => {
    // ноты каждые 0.5 с: при 120 BPM (шаг 0.125 с) старт = каждые 4 шага,
    // при 60 BPM (шаг 0.25 с) — каждые 2 шага
    const notes: MelodyNote[] = Array.from({ length: 8 }, (_, i) => ({
      start: i * 0.5,
      duration: 0.4,
      midi: 69 + (i % 2) * 3,
      velocity: 0.8,
    }));
    const a = baseAnalysis({ notes });
    const fast = compose(a, { style: 'ru-trap', references: [], mood: 'auto', seed: 2, bpm: 120 });
    const slow = compose(a, { style: 'ru-trap', references: [], mood: 'auto', seed: 2, bpm: 60 });
    expect(fast.bpm).toBe(120);
    expect(slow.bpm).toBe(60);
    const firstSteps = (sc: typeof fast) => {
      const verse = sc.sections.find((s) => s.name === 'verseA')!;
      return sc.events
        .filter((e) => e.instrument === 'lead' && e.step >= verse.startBar * 16)
        .sort((x, y) => x.step - y.step)
        .slice(0, 3)
        .map((e) => e.step - verse.startBar * 16);
    };
    const f = firstSteps(fast);
    const s = firstSteps(slow);
    expect(Math.round(f[1] - f[0])).toBe(4);
    expect(Math.round(s[1] - s[0])).toBe(2);
  });
});
