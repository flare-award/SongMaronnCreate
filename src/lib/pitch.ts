/**
 * Детектор высоты тона — алгоритм YIN (de Cheveigné & Kawahara, 2002)
 * с кумулятивной нормализацией и параболической интерполяцией.
 */

export interface PitchFrame {
  /** время центра кадра, сек */
  time: number;
  /** частота, Гц; 0 если кадр не вокализован */
  freq: number;
  /** 0..1, выше — надёжнее */
  clarity: number;
  /** RMS кадра */
  rms: number;
}

export interface YinOptions {
  sampleRate: number;
  frameSize?: number;
  hopSize?: number;
  fMin?: number;
  fMax?: number;
  threshold?: number;
}

export function yinFrame(
  frame: Float32Array,
  sampleRate: number,
  fMin: number,
  fMax: number,
  threshold: number,
  diff: Float32Array,
  cmnd: Float32Array,
): { freq: number; clarity: number } {
  const n = frame.length;
  const tauMax = Math.min(Math.floor(sampleRate / fMin), Math.floor(n / 2));
  const tauMin = Math.max(2, Math.floor(sampleRate / fMax));

  // Разностная функция
  for (let tau = tauMin - 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i + tau < n && i < n - tauMax; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Кумулятивная нормализация
  let running = 0;
  cmnd[tauMin - 1] = 1;
  for (let tau = tauMin; tau <= tauMax; tau++) {
    running += diff[tau];
    cmnd[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
  }

  // Поиск первого минимума ниже порога
  let tauEst = -1;
  for (let tau = tauMin + 1; tau < tauMax; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 < tauMax && cmnd[tau + 1] < cmnd[tau]) tau++;
      tauEst = tau;
      break;
    }
  }
  // Если порог не достигнут — берём глобальный минимум (с низкой уверенностью)
  if (tauEst === -1) {
    let minVal = Infinity;
    for (let tau = tauMin + 1; tau < tauMax; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        tauEst = tau;
      }
    }
    if (tauEst === -1) return { freq: 0, clarity: 0 };
  }

  // Параболическая интерполяция
  let betterTau = tauEst;
  if (tauEst > tauMin && tauEst < tauMax - 1) {
    const s0 = cmnd[tauEst - 1];
    const s1 = cmnd[tauEst];
    const s2 = cmnd[tauEst + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) betterTau = tauEst + (s2 - s0) / denom;
  }

  const clarity = Math.max(0, Math.min(1, 1 - cmnd[tauEst]));
  return { freq: sampleRate / betterTau, clarity };
}

/** Прогон YIN по всему сигналу. */
export function trackPitch(signal: Float32Array, opts: YinOptions): PitchFrame[] {
  const {
    sampleRate,
    frameSize = 1024,
    hopSize = 256,
    fMin = 65,
    fMax = 1300,
    threshold = 0.15,
  } = opts;

  const frames: PitchFrame[] = [];
  const diff = new Float32Array(frameSize);
  const cmnd = new Float32Array(frameSize);
  const frame = new Float32Array(frameSize);

  for (let start = 0; start + frameSize <= signal.length; start += hopSize) {
    frame.set(signal.subarray(start, start + frameSize));
    let rms = 0;
    for (let i = 0; i < frameSize; i++) rms += frame[i] * frame[i];
    rms = Math.sqrt(rms / frameSize);

    const time = (start + frameSize / 2) / sampleRate;
    if (rms < 1e-4) {
      frames.push({ time, freq: 0, clarity: 0, rms });
      continue;
    }
    const { freq, clarity } = yinFrame(frame, sampleRate, fMin, fMax, threshold, diff, cmnd);
    frames.push({
      time,
      freq: clarity > 0.5 && freq >= fMin && freq <= fMax ? freq : 0,
      clarity,
      rms,
    });
  }
  return frames;
}

/** Медианный фильтр по частотам (вокализованные кадры), сглаживает выбросы/октавные скачки. */
export function medianSmooth(frames: PitchFrame[], radius = 2): PitchFrame[] {
  const out = frames.map((f) => ({ ...f }));
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].freq <= 0) continue;
    const window: number[] = [];
    for (let j = Math.max(0, i - radius); j <= Math.min(frames.length - 1, i + radius); j++) {
      if (frames[j].freq > 0) window.push(frames[j].freq);
    }
    if (window.length >= 2) {
      window.sort((a, b) => a - b);
      out[i].freq = window[Math.floor(window.length / 2)];
    }
  }
  return out;
}
