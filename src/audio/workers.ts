/** Клиенты воркеров: анализ мелодии и предобработка вокала вне главного потока. */
import type { MelodyAnalysis } from '../lib/analysis';
import type { PreprocessSettings } from '../lib/vocaldsp';
import AnalysisWorker from '../workers/analysis.worker?worker';
import VocalFxWorker from '../workers/vocalfx.worker?worker';

let reqId = 0;

function runWorker<T>(worker: Worker, payload: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      worker.removeEventListener('message', onMessage);
      worker.terminate();
      if (e.data.ok) resolve(e.data.result as T);
      else reject(new Error(e.data.error));
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage({ id, ...payload }, transfer);
  });
}

export function analyzeInWorker(signal: Float32Array, sampleRate: number): Promise<MelodyAnalysis> {
  const w = new AnalysisWorker();
  return runWorker<MelodyAnalysis>(w, { signal, sampleRate }, [signal.buffer]);
}

export function preprocessVocalInWorker(
  signal: Float32Array,
  sampleRate: number,
  settings: PreprocessSettings,
): Promise<Float32Array> {
  const w = new VocalFxWorker();
  return runWorker<Float32Array>(w, { signal, sampleRate, settings }, [signal.buffer]);
}
