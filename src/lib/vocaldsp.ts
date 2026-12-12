/**
 * Офлайн-DSP для вокала (чистые функции, выполняются в Web Worker):
 *  - Noise gate (шумоподавление пауз)
 *  - De-esser (split-band компрессия сибилянтов 5–9 кГц)
 *  - Pitch correction (гранулярная коррекция к ближайшей ноте гаммы)
 */
import { trackPitch, medianSmooth } from './pitch';
import { freqToMidi, midiToFreq, snapToScale, type Key } from './theory';

export interface PreprocessSettings {
  gate: { enabled: boolean; thresholdDb: number }; // -70..-20
  deesser: { enabled: boolean; amount: number }; // 0..1
  pitchCorrection: { enabled: boolean; strength: number; key: Key }; // strength 0..1
}

export const DEFAULT_PREPROCESS: PreprocessSettings = {
  gate: { enabled: true, thresholdDb: -48 },
  deesser: { enabled: true, amount: 0.4 },
  pitchCorrection: { enabled: false, strength: 0.7, key: { tonic: 9, mode: 'minor' } },
};

/* ------------------------------ Noise gate ------------------------------ */

export function noiseGate(signal: Float32Array, sampleRate: number, thresholdDb: number): Float32Array {
  const out = new Float32Array(signal.length);
  const win = Math.max(32, Math.floor(sampleRate * 0.01));
  const threshold = Math.pow(10, thresholdDb / 20);
  const attack = Math.exp(-1 / (sampleRate * 0.003));
  const release = Math.exp(-1 / (sampleRate * 0.12));
  const hold = Math.floor(sampleRate * 0.05);

  // RMS-огибающая
  let sum = 0;
  const sq = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) sq[i] = signal[i] * signal[i];
  let gain = 0;
  let holdCount = 0;
  for (let i = 0; i < signal.length; i++) {
    sum += sq[i];
    if (i >= win) sum -= sq[i - win];
    const rms = Math.sqrt(Math.max(0, sum) / win);
    const open = rms > threshold;
    let target: number;
    if (open) {
      target = 1;
      holdCount = hold;
    } else if (holdCount > 0) {
      holdCount--;
      target = 1;
    } else {
      target = 0;
    }
    const coeff = target > gain ? attack : release;
    gain = coeff * gain + (1 - coeff) * target;
    out[i] = signal[i] * gain;
  }
  return out;
}

/* ------------------------------ Biquad (для де-эссера) ------------------------------ */

interface Biquad {
  b0: number; b1: number; b2: number; a1: number; a2: number;
}

function bandpassCoeffs(sampleRate: number, freq: number, q: number): Biquad {
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w0)) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(signal: Float32Array, c: Biquad): Float32Array {
  const out = new Float32Array(signal.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x = signal[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/* ------------------------------ De-esser ------------------------------ */

export function deEss(signal: Float32Array, sampleRate: number, amount: number): Float32Array {
  // выделяем сибилянтную полосу, компрессируем её по собственной огибающей,
  // вычитаем сжатое из исходного: out = full - band * reduction
  const band = applyBiquad(signal, bandpassCoeffs(sampleRate, 6800, 0.9));
  const out = new Float32Array(signal.length);
  const attack = Math.exp(-1 / (sampleRate * 0.002));
  const release = Math.exp(-1 / (sampleRate * 0.04));
  const threshold = 0.035 * (1.3 - amount); // ниже порог при большем amount
  let envlp = 0;
  for (let i = 0; i < signal.length; i++) {
    const a = Math.abs(band[i]);
    const coeff = a > envlp ? attack : release;
    envlp = coeff * envlp + (1 - coeff) * a;
    let reduction = 0;
    if (envlp > threshold) {
      const over = envlp / threshold;
      // мягкое колено, макс. подавление ~85% полосы
      reduction = Math.min(0.85, (1 - 1 / over) * (0.5 + amount * 0.5));
    }
    out[i] = signal[i] - band[i] * reduction;
  }
  return out;
}

/* ------------------------------ Pitch correction ------------------------------ */

/**
 * Гранулярная питч-коррекция: YIN-трек → целевая нота гаммы → плавная кривая
 * коэффициента → ресемплинг грана с окном Ханна и overlap-add.
 * Честная оценка: это базовый автотюн, качественный для умеренных поправок (<±1 пт).
 */
export function pitchCorrect(
  signal: Float32Array,
  sampleRate: number,
  key: Key,
  strength: number,
): Float32Array {
  // YIN гоняем на декимированной копии (~16 кГц) — на порядок быстрее,
  // точности для вокала достаточно; сдвиг применяем на полной частоте.
  const D = Math.max(1, Math.floor(sampleRate / 16000));
  let track = signal;
  let trackRate = sampleRate;
  if (D > 1) {
    const dec = new Float32Array(Math.floor(signal.length / D));
    for (let i = 0; i < dec.length; i++) {
      let s = 0;
      const base = i * D;
      for (let j = 0; j < D; j++) s += signal[base + j];
      dec[i] = s / D;
    }
    track = dec;
    trackRate = sampleRate / D;
  }
  const hop = 256;
  const frames = medianSmooth(trackPitch(track, { sampleRate: trackRate, hopSize: hop, frameSize: 1024 }), 3);
  if (frames.length === 0) return signal.slice();
  const hopFull = hop * D; // шаг кадров в сэмплах полной частоты

  // кривая коррекции по кадрам
  const ratios = new Float32Array(frames.length).fill(1);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.freq <= 0) continue;
    const midi = freqToMidi(f.freq);
    const target = snapToScale(midi, key);
    const corrected = midi + (target - midi) * strength;
    ratios[i] = midiToFreq(corrected) / f.freq;
  }
  // сглаживание кривой (экспоненциальное, имитирует "скорость" автотюна)
  const smoothed = new Float32Array(ratios.length);
  let s = 1;
  const alpha = 0.35 + strength * 0.45; // сильнее → быстрее тянет
  for (let i = 0; i < ratios.length; i++) {
    s = s + (ratios[i] - s) * alpha;
    smoothed[i] = Math.max(0.7, Math.min(1.4, s));
  }

  // гранулярный пич-шифт с переменным коэффициентом
  const grain = 2048;
  const synthesisHop = grain / 4;
  const out = new Float32Array(signal.length);
  const norm = new Float32Array(signal.length);
  const window = new Float32Array(grain);
  for (let i = 0; i < grain; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / grain);

  for (let pos = 0; pos + grain < signal.length; pos += synthesisHop) {
    const frameIdx = Math.min(frames.length - 1, Math.floor(pos / hopFull));
    const ratio = smoothed[frameIdx];
    for (let i = 0; i < grain; i++) {
      const srcPos = pos + i * ratio;
      const i0 = Math.floor(srcPos);
      if (i0 + 1 >= signal.length) break;
      const frac = srcPos - i0;
      const sample = signal[i0] * (1 - frac) + signal[i0 + 1] * frac;
      out[pos + i] += sample * window[i];
      norm[pos + i] += window[i];
    }
  }
  for (let i = 0; i < out.length; i++) {
    if (norm[i] > 1e-4) out[i] /= norm[i];
    else out[i] = signal[i];
  }
  return out;
}

/* ------------------------------ Пайплайн ------------------------------ */

export function preprocessVocal(
  signal: Float32Array,
  sampleRate: number,
  settings: PreprocessSettings,
): Float32Array {
  let x = signal;
  if (settings.gate.enabled) x = noiseGate(x, sampleRate, settings.gate.thresholdDb);
  if (settings.deesser.enabled && settings.deesser.amount > 0.01) {
    x = deEss(x, sampleRate, settings.deesser.amount);
  }
  if (settings.pitchCorrection.enabled && settings.pitchCorrection.strength > 0.01) {
    x = pitchCorrect(x, sampleRate, settings.pitchCorrection.key, settings.pitchCorrection.strength);
  }
  return x;
}
