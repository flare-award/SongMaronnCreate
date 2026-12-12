/**
 * Полный анализ напетой мелодии:
 *  - питч-трекинг (YIN) → сегментация нот
 *  - онсеты → оценка темпа
 *  - гистограмма pitch classes → тональность
 *  - квантование мелодии в 16-е доли
 */
import { trackPitch, medianSmooth, type PitchFrame } from './pitch';
import { detectKey, freqToMidi, snapToScale, type Key } from './theory';

export interface MelodyNote {
  /** старт, сек (в исходной записи) */
  start: number;
  /** длительность, сек */
  duration: number;
  /** midi (целое после снэпа) */
  midi: number;
  /** средняя громкость 0..1 */
  velocity: number;
}

export interface QuantNote {
  /** старт в 16-х долях от начала лупа */
  step: number;
  /** длительность в 16-х долях (>=1) */
  steps: number;
  midi: number;
  velocity: number;
}

export interface MelodyAnalysis {
  sampleRate: number;
  durationSec: number;
  notes: MelodyNote[];
  bpm: number;
  bpmConfidence: number;
  key: Key;
  keyConfidence: number;
  /** мелодия, уквантованная в 16-е, длина = loopBars * 16 */
  quantized: QuantNote[];
  loopBars: number;
  /** средний midi мелодии */
  medianMidi: number;
  /** плотность нот (нот в секунду) — характер мелодии */
  density: number;
  /** общий диапазон в полутонах */
  rangeSemitones: number;
  /** доля вокализованного времени */
  voicedRatio: number;
}

/* ------------------------- Сегментация нот ------------------------- */

export function segmentNotes(frames: PitchFrame[], hopSec: number): MelodyNote[] {
  const notes: MelodyNote[] = [];
  let cur: { startIdx: number; midis: number[]; rms: number[] } | null = null;

  const flush = (endIdx: number) => {
    if (!cur) return;
    const dur = (endIdx - cur.startIdx) * hopSec;
    if (dur >= 0.09 && cur.midis.length >= 3) {
      const sorted = [...cur.midis].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const meanRms = cur.rms.reduce((a, b) => a + b, 0) / cur.rms.length;
      notes.push({
        start: frames[cur.startIdx].time,
        duration: dur,
        midi: Math.round(median),
        velocity: Math.min(1, meanRms * 6),
      });
    }
    cur = null;
  };

  let gapCount = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const voiced = f.freq > 0 && f.clarity > 0.55;
    if (!voiced) {
      gapCount++;
      if (gapCount >= 3) flush(i - gapCount + 1);
      continue;
    }
    gapCount = 0;
    const midi = freqToMidi(f.freq);
    if (!cur) {
      cur = { startIdx: i, midis: [midi], rms: [f.rms] };
      continue;
    }
    // медиана текущей ноты
    const sorted = [...cur.midis].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (Math.abs(midi - median) > 0.8 && cur.midis.length >= 3) {
      // проверяем, что скачок устойчив (следующие кадры тоже далеко)
      let sustained = 0;
      for (let j = i; j < Math.min(frames.length, i + 3); j++) {
        if (frames[j].freq > 0 && Math.abs(freqToMidi(frames[j].freq) - median) > 0.8) sustained++;
      }
      if (sustained >= 2) {
        flush(i);
        cur = { startIdx: i, midis: [midi], rms: [f.rms] };
        continue;
      }
    }
    cur.midis.push(midi);
    cur.rms.push(f.rms);
  }
  flush(frames.length);
  return notes;
}

/* ------------------------- Онсеты и темп ------------------------- */

/** Огибающая силы онсетов по RMS-кадрам (half-wave rectified log-energy diff). */
export function onsetEnvelope(frames: PitchFrame[]): number[] {
  const env: number[] = [0];
  for (let i = 1; i < frames.length; i++) {
    const prev = Math.log10(1e-6 + frames[i - 1].rms);
    const curr = Math.log10(1e-6 + frames[i].rms);
    env.push(Math.max(0, curr - prev));
  }
  return env;
}

export function pickOnsets(frames: PitchFrame[], noteStarts: number[]): number[] {
  const env = onsetEnvelope(frames);
  const times: number[] = [];
  const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
  const thr = Math.max(0.05, mean * 2.2);
  for (let i = 2; i < env.length - 2; i++) {
    if (env[i] > thr && env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] > env[i - 2] && env[i] > env[i + 2]) {
      const t = frames[i].time;
      if (times.length === 0 || t - times[times.length - 1] > 0.09) times.push(t);
    }
  }
  // объединяем с началами нот
  const all = [...times, ...noteStarts].sort((a, b) => a - b);
  const merged: number[] = [];
  for (const t of all) {
    if (merged.length === 0 || t - merged[merged.length - 1] > 0.07) merged.push(t);
  }
  return merged;
}

/**
 * Оценка темпа: гистограмма межонсетных интервалов с гармоническим сворачиванием
 * в диапазон 68..176 BPM + скоринг сетки по попаданию онсетов.
 */
export function estimateTempo(onsets: number[]): { bpm: number; confidence: number } {
  if (onsets.length < 3) return { bpm: 140, confidence: 0.1 };

  const iois: number[] = [];
  for (let i = 1; i < onsets.length; i++) {
    for (let j = i; j < Math.min(onsets.length, i + 4); j++) {
      const d = onsets[j] - onsets[i - 1];
      if (d > 0.18 && d < 2.5) iois.push(d);
    }
  }
  if (iois.length === 0) return { bpm: 140, confidence: 0.1 };

  // кандидаты BPM из IOI (интервал = 1/4, 1/8 или 1/16)
  const candScores = new Map<number, number>();
  const fold = (bpm: number): number => {
    let b = bpm;
    while (b < 68) b *= 2;
    while (b > 176) b /= 2;
    return b;
  };
  for (const ioi of iois) {
    for (const mult of [1, 2, 4]) {
      const bpm = fold(60 / (ioi / mult));
      const bucket = Math.round(bpm);
      candScores.set(bucket, (candScores.get(bucket) ?? 0) + 1 / mult);
    }
  }
  // сгладим по соседним бакетам и выберем топ-кандидатов
  const buckets = [...candScores.entries()];
  const smooth = new Map<number, number>();
  for (const [b, s] of buckets) {
    for (const d of [-1, 0, 1]) {
      smooth.set(b + d, (smooth.get(b + d) ?? 0) + s * (d === 0 ? 1 : 0.5));
    }
  }
  const top = [...smooth.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  // скоринг: насколько онсеты ложатся на сетку 8-х данного BPM
  let best = { bpm: 140, score: -1 };
  for (const [bpm] of top) {
    const eighth = 60 / bpm / 2;
    let fit = 0;
    for (const t of onsets) {
      const phase = (t % eighth) / eighth;
      const dist = Math.min(phase, 1 - phase);
      fit += Math.max(0, 1 - dist * 4);
    }
    fit /= onsets.length;
    if (fit > best.score) best = { bpm, score: fit };
  }
  const confidence = Math.max(0.1, Math.min(1, best.score));
  return { bpm: Math.round(best.bpm), confidence };
}

/* ------------------------- Квантование ------------------------- */

export function quantizeMelody(
  notes: MelodyNote[],
  bpm: number,
  key: Key,
): { quantized: QuantNote[]; loopBars: number } {
  if (notes.length === 0) return { quantized: [], loopBars: 4 };
  const stepSec = 60 / bpm / 4; // 16-я
  const t0 = notes[0].start;
  const quantized: QuantNote[] = [];

  for (const n of notes) {
    const step = Math.round((n.start - t0) / stepSec);
    const steps = Math.max(1, Math.round(n.duration / stepSec));
    const snapped = snapToScale(n.midi, key);
    // снэп в гамму только если нота близка (< 0.7 полутона), иначе оставляем хроматику
    const midi = Math.abs(snapped - n.midi) <= 0.7 ? snapped : n.midi;
    quantized.push({ step, steps, midi, velocity: n.velocity });
  }

  // убираем наложения одинаковых стартов (оставляем более длинную/громкую)
  quantized.sort((a, b) => a.step - b.step || b.steps - a.steps);
  const dedup: QuantNote[] = [];
  for (const q of quantized) {
    const prev = dedup[dedup.length - 1];
    if (prev && q.step === prev.step) continue;
    if (prev && q.step < prev.step + prev.steps) prev.steps = q.step - prev.step || 1;
    dedup.push(q);
  }

  const lastEnd = dedup.reduce((m, q) => Math.max(m, q.step + q.steps), 0);
  const bars = Math.max(1, Math.ceil(lastEnd / 16));
  // округляем до 2/4/8 тактов
  let loopBars: number;
  if (bars <= 2) loopBars = 2;
  else if (bars <= 4) loopBars = 4;
  else loopBars = 8;
  // обрезаем хвосты за пределами лупа
  const total = loopBars * 16;
  const clipped = dedup
    .filter((q) => q.step < total)
    .map((q) => ({ ...q, steps: Math.min(q.steps, total - q.step) }));
  return { quantized: clipped, loopBars };
}

/* ------------------------- Главная функция ------------------------- */

export function analyzeMelody(signal: Float32Array, sampleRate: number): MelodyAnalysis {
  const hopSize = 256;
  const frames = medianSmooth(trackPitch(signal, { sampleRate, hopSize }), 2);
  const hopSec = hopSize / sampleRate;
  const notes = segmentNotes(frames, hopSec);

  // Гистограмма pitch classes, взвешенная длительностью и громкостью
  const hist = new Array(12).fill(0);
  for (const n of notes) {
    hist[((n.midi % 12) + 12) % 12] += n.duration * (0.5 + n.velocity * 0.5);
  }
  const { key, confidence: keyConfidence } =
    notes.length > 0 ? detectKey(hist) : { key: { tonic: 9, mode: 'minor' as const }, confidence: 0 };

  const onsets = pickOnsets(frames, notes.map((n) => n.start));
  const { bpm, confidence: bpmConfidence } = estimateTempo(onsets);

  const { quantized, loopBars } = quantizeMelody(notes, bpm, key);

  const midis = notes.map((n) => n.midi).sort((a, b) => a - b);
  const medianMidi = midis.length ? midis[Math.floor(midis.length / 2)] : 60;
  const voiced = frames.filter((f) => f.freq > 0).length;
  const durationSec = signal.length / sampleRate;

  return {
    sampleRate,
    durationSec,
    notes,
    bpm,
    bpmConfidence,
    key,
    keyConfidence,
    quantized,
    loopBars,
    medianMidi,
    density: durationSec > 0 ? notes.length / durationSec : 0,
    rangeSemitones: midis.length ? midis[midis.length - 1] - midis[0] : 0,
    voicedRatio: frames.length ? voiced / frames.length : 0,
  };
}
