/// <reference lib="webworker" />
/** Анализ мелодии в отдельном потоке — интерфейс не блокируется. */
import { analyzeMelody } from '../lib/analysis';

self.onmessage = (e: MessageEvent) => {
  const { id, signal, sampleRate } = e.data as { id: number; signal: Float32Array; sampleRate: number };
  try {
    const result = analyzeMelody(signal, sampleRate);
    (self as unknown as Worker).postMessage({ id, ok: true, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
