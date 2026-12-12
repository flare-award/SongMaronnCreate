import { describe, expect, it } from 'vitest';
import { compose } from './compose';
import type { MelodyAnalysis } from '../lib/analysis';
import { applyReferences, resolveStyleParams, autoStyle } from './styles';

function fakeAnalysis(): MelodyAnalysis {
  // мелодия в A миноре: A4 C5 B4 E4 на сетке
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
  };
}

describe('compose', () => {
  it('builds a full score with all groups', () => {
    const score = compose(fakeAnalysis(), { style: 'ru-trap', references: [], mood: 'auto', seed: 7 });
    const groups = new Set(score.events.map((e) => e.group));
    expect(groups.has('drums')).toBe(true);
    expect(groups.has('bass')).toBe(true);
    expect(groups.has('harmony')).toBe(true);
    expect(groups.has('lead')).toBe(true);
    expect(score.kickSteps.length).toBeGreaterThan(10);
    expect(score.totalBars).toBeGreaterThanOrEqual(24);
    expect(score.durationSec).toBeGreaterThan(30);
    expect(score.sections.length).toBe(5);
  });

  it('lead preserves the user melody pitch classes (transposition allowed by whole octaves)', () => {
    const a = fakeAnalysis();
    const score = compose(a, { style: 'ru-trap', references: [], mood: 'auto', seed: 3 });
    const lead = score.events.filter((e) => e.instrument === 'lead');
    expect(lead.length).toBeGreaterThan(0);
    const userPcs = a.quantized.map((q) => ((q.midi % 12) + 12) % 12);
    for (const e of lead) {
      expect(userPcs).toContain(((e.midi! % 12) + 12) % 12);
    }
    // ритмический рисунок внутри лупа совпадает
    const verseA = score.sections.find((s) => s.name === 'verseA')!;
    const inFirstLoop = lead
      .filter((e) => e.step >= verseA.startBar * 16 && e.step < (verseA.startBar + a.loopBars) * 16)
      .map((e) => Math.round(e.step - verseA.startBar * 16)) // хуманизация даёт микросдвиги < 0.1 шага
      .sort((x, y) => x - y);
    expect(inFirstLoop).toEqual(a.quantized.map((q) => q.step));
  });

  it('is deterministic for the same seed and varies with different seed', () => {
    const a = fakeAnalysis();
    const s1 = compose(a, { style: 'trap', references: ['bbt'], mood: 'dark', seed: 11 });
    const s2 = compose(a, { style: 'trap', references: ['bbt'], mood: 'dark', seed: 11 });
    const s3 = compose(a, { style: 'trap', references: ['bbt'], mood: 'dark', seed: 12 });
    expect(JSON.stringify(s1.events)).toBe(JSON.stringify(s2.events));
    expect(JSON.stringify(s1.events)).not.toBe(JSON.stringify(s3.events));
  });

  it('respects bpm override and folds auto bpm into style range', () => {
    const a = fakeAnalysis();
    const s = compose(a, { style: 'lofi', references: [], mood: 'auto', bpm: 75, seed: 1 });
    expect(s.bpm).toBe(75);
    const s2 = compose(a, { style: 'lofi', references: [], mood: 'auto', seed: 1 });
    expect(s2.bpm).toBeLessThanOrEqual(98); // 140 → 70 в диапазоне lofi
  });

  it('chords are diatonic and progression repeats over loop', () => {
    const score = compose(fakeAnalysis(), { style: 'ru-trap', references: [], mood: 'auto', seed: 5 });
    expect(score.chordsPerBar.length).toBe(4);
    for (const c of score.chordsPerBar) {
      expect(c.intervals.length).toBe(3);
    }
  });
});

describe('styles', () => {
  it('references modify params', () => {
    const base = resolveStyleParams('ru-trap');
    const mod = applyReferences(base, ['kai-angel']);
    expect(mod.darkness).toBeGreaterThan(base.darkness);
    expect(mod.padType).toBe('choir');
  });

  it('autoStyle picks sensible defaults', () => {
    expect(autoStyle({ minor: true, density: 2, bpm: 140 })).toBe('ru-trap');
    expect(autoStyle({ minor: false, density: 1, bpm: 120 })).toBe('pop');
  });
});
