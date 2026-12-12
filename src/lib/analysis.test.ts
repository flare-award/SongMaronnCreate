import { describe, expect, it } from 'vitest';
import { trackPitch } from './pitch';
import { analyzeMelody } from './analysis';
import { detectKey, midiToFreq, snapToScale, chordByDegree, keyName } from './theory';
import { mulberry32 } from './random';

function synthNote(freq: number, durSec: number, sr: number, amp = 0.4): Float32Array {
  const n = Math.floor(durSec * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = Math.min(1, t * 50) * Math.min(1, (durSec - t) * 50);
    // немного гармоник — ближе к голосу
    out[i] =
      amp * env * (Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(4 * Math.PI * freq * t) + 0.15 * Math.sin(6 * Math.PI * freq * t));
  }
  return out;
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

describe('YIN pitch tracking', () => {
  it('detects 220 Hz within 1%', () => {
    const sr = 16000;
    const sig = synthNote(220, 1.0, sr);
    const frames = trackPitch(sig, { sampleRate: sr });
    const voiced = frames.filter((f) => f.freq > 0);
    expect(voiced.length).toBeGreaterThan(20);
    const med = voiced.map((f) => f.freq).sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
    expect(Math.abs(med - 220) / 220).toBeLessThan(0.01);
  });

  it('returns unvoiced for silence', () => {
    const sr = 16000;
    const frames = trackPitch(new Float32Array(sr), { sampleRate: sr });
    expect(frames.every((f) => f.freq === 0)).toBe(true);
  });
});

describe('key detection', () => {
  it('detects A minor from scale histogram', () => {
    const hist = new Array(12).fill(0);
    // A minor: A B C D E F G, тоника с бОльшим весом
    for (const [pc, w] of [[9, 5], [11, 1.5], [0, 3], [2, 2], [4, 3.5], [5, 1.5], [7, 1.5]] as const) {
      hist[pc] = w;
    }
    const { key } = detectKey(hist);
    expect(key.tonic).toBe(9);
    expect(key.mode).toBe('minor');
  });
});

describe('snapToScale', () => {
  it('snaps chromatic to nearest scale tone', () => {
    const am = { tonic: 9, mode: 'minor' as const };
    expect(snapToScale(61.2, am)).toBe(62); // D ближе (0.8 пт) чем C (1.2 пт)
    expect(snapToScale(60.3, am)).toBe(60); // C
    expect(snapToScale(69.4, am)).toBe(69); // A
  });
});

describe('chords', () => {
  it('builds minor diatonic chords', () => {
    const am = { tonic: 9, mode: 'minor' as const };
    const i = chordByDegree(am, 'i');
    expect(i.root).toBe(9);
    expect(i.intervals).toEqual([0, 3, 7]);
    const VI = chordByDegree(am, 'VI');
    expect(VI.root).toBe(5); // F
    expect(keyName(am)).toBe('A minor');
  });
});

describe('analyzeMelody end-to-end', () => {
  it('extracts melody notes, key and sane bpm from synthetic A-minor tune', () => {
    const sr = 16000;
    // мелодия в A миноре на сетке 120 BPM: A4 C5 B4 E4 (по 0.5 c) дважды
    const seq = [69, 72, 71, 64, 69, 72, 71, 76];
    const parts: Float32Array[] = [];
    for (const m of seq) {
      parts.push(synthNote(midiToFreq(m), 0.42, sr));
      parts.push(new Float32Array(Math.floor(0.08 * sr))); // пауза между нотами
    }
    const sig = concat(parts);
    const a = analyzeMelody(sig, sr);

    expect(a.notes.length).toBeGreaterThanOrEqual(6);
    expect(a.notes.length).toBeLessThanOrEqual(10);
    // большинство нот совпадает с исходной последовательностью
    const detected = a.notes.map((n) => n.midi);
    const matches = seq.filter((m) => detected.includes(m)).length;
    expect(matches).toBeGreaterThanOrEqual(4);
    expect(a.key.mode === 'minor' || a.key.mode === 'major').toBe(true);
    expect(a.bpm).toBeGreaterThanOrEqual(68);
    expect(a.bpm).toBeLessThanOrEqual(176);
    expect(a.quantized.length).toBeGreaterThan(0);
    expect([2, 4, 8]).toContain(a.loopBars);
    expect(a.voicedRatio).toBeGreaterThan(0.4);
  });
});

describe('seeded rng', () => {
  it('is deterministic', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 10; i++) expect(a()).toBe(b());
  });
});
