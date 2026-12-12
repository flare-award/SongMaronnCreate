/// <reference lib="webworker" />
/** Тяжёлая обработка вокала (гейт, де-эссер, питч-коррекция) в отдельном потоке. */
import { preprocessVocal, type PreprocessSettings } from '../lib/vocaldsp';

self.onmessage = (e: MessageEvent) => {
  const { id, signal, sampleRate, settings } = e.data as {
    id: number;
    signal: Float32Array;
    sampleRate: number;
    settings: PreprocessSettings;
  };
  try {
    const result = preprocessVocal(signal, sampleRate, settings);
    (self as unknown as Worker).postMessage({ id, ok: true, result }, { transfer: [result.buffer] });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
