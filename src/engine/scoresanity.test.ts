import { describe, it, expect } from 'vitest';
import { compose } from './compose';
import type { MelodyAnalysis } from '../lib/analysis';
import { STYLES } from './styles';

const analyses: MelodyAnalysis[] = [
  // короткая низкая мелодия
  {
    sampleRate: 16000, durationSec: 5, notes: [], bpm: 95, bpmConfidence: 0.5,
    key: { tonic: 2, mode: 'minor' }, keyConfidence: 0.6,
    quantized: [
      { step: 0, steps: 2, midi: 50, velocity: 0.6 },
      { step: 4, steps: 2, midi: 53, velocity: 0.7 },
      { step: 8, steps: 4, midi: 55, velocity: 0.8 },
      { step: 14, steps: 2, midi: 57, velocity: 0.5 },
    ],
    loopBars: 2, medianMidi: 54, density: 0.8, rangeSemitones: 7, voicedRatio: 0.6,
  },
  // длинная высокая (свист)
  {
    sampleRate: 16000, durationSec: 14, notes: [], bpm: 150, bpmConfidence: 0.7,
    key: { tonic: 7, mode: 'major' }, keyConfidence: 0.5,
    quantized: Array.from({ length: 20 }, (_, i) => ({
      step: i * 6, steps: 4, midi: 86 + (i % 5), velocity: 0.7,
    })).filter((q) => q.step < 128),
    loopBars: 8, medianMidi: 88, density: 1.5, rangeSemitones: 5, voicedRatio: 0.8,
  },
];

describe('score sanity across styles and seeds', () => {
  for (const a of analyses) {
    for (const st of STYLES.map((s) => s.id)) {
      for (const seed of [1, 999, 424242]) {
        it(`${st} seed=${seed} loop=${a.loopBars}`, () => {
          const score = compose(a, { style: st, references: ['kai-angel', 'aarne'], mood: 'aggressive', seed });
          // нет событий с отрицательным временем (кроме guarded riser)
          for (const e of score.events) {
            if (e.instrument !== 'riser') expect(e.step).toBeGreaterThanOrEqual(0);
            expect(e.steps).toBeGreaterThan(0);
            expect(e.velocity).toBeGreaterThan(0);
            expect(e.velocity).toBeLessThanOrEqual(1.01);
            if (e.midi !== undefined) {
              expect(e.midi).toBeGreaterThanOrEqual(12); // не ниже C0
              expect(e.midi).toBeLessThanOrEqual(110);
            }
            expect(e.step).toBeLessThan(score.totalBars * 16 + 1);
          }
          // бас в басовом регистре
          for (const e of score.events.filter((x) => x.group === 'bass')) {
            expect(e.midi!).toBeGreaterThanOrEqual(21);
            expect(e.midi!).toBeLessThanOrEqual(60);
          }
          // лид в разумном регистре
          for (const e of score.events.filter((x) => x.instrument === 'lead')) {
            expect(e.midi!).toBeGreaterThanOrEqual(40);
            expect(e.midi!).toBeLessThanOrEqual(103);
          }
          expect(score.durationSec).toBeGreaterThan(20);
          expect(score.durationSec).toBeLessThan(240);
          expect(score.bpm).toBeGreaterThanOrEqual(60);
          expect(score.bpm).toBeLessThanOrEqual(200);
        });
      }
    }
  }
});
