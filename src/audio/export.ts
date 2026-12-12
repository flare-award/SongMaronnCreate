/**
 * Экспорт: финальный микс / инструментал / вокал / стемы, WAV (16/24 бит) и MP3
 * (192/320 кбит/с), версии Original / Slowed / Sped Up (варispeed: скорость+тональность).
 * Рендер полностью повторяет граф воспроизведения — «что слышно, то и скачивается».
 */
import { audioBufferToWavInput } from '../lib/wav';
import EncodeWorker from '../workers/encode.worker?worker';
import { buildVocalChain, type VocalFxSettings } from './vocalChain';
import type { MixSettings, VocalClip } from './player';
import { RENDER_SAMPLE_RATE } from '../engine/render';

export interface MixdownInput {
  beat: AudioBuffer | null;
  vocal: AudioBuffer | null; // предобработанный буфер
  fx: VocalFxSettings;
  clip: VocalClip;
  mix: MixSettings;
  bpm: number;
}

export type ExportTarget = 'full' | 'beat' | 'vocal';

/** Рендер микса (или отдельной дорожки) на скорости 1. */
export async function renderMixdown(input: MixdownInput, target: ExportTarget): Promise<AudioBuffer> {
  const sr = RENDER_SAMPLE_RATE;
  const includeBeat = target !== 'vocal' && !!input.beat;
  const includeVocal = target !== 'beat' && !!input.vocal && !input.clip.muted;

  const clipLen = input.vocal
    ? Math.max(0, (input.clip.trimEndSec > 0 ? input.clip.trimEndSec : input.vocal.duration) - input.clip.trimStartSec)
    : 0;
  const vocalEnd = includeVocal ? input.clip.offsetSec + clipLen + 2 : 0; // хвост на реверб
  const beatEnd = includeBeat ? input.beat!.duration : 0;
  const durationSec = Math.max(beatEnd, vocalEnd, 1);

  const ctx = new OfflineAudioContext(2, Math.ceil(durationSec * sr), sr);
  const master = ctx.createGain();
  master.gain.value = input.mix.masterGain;
  master.connect(ctx.destination);

  if (includeBeat) {
    const src = ctx.createBufferSource();
    src.buffer = input.beat!;
    const g = ctx.createGain();
    g.gain.value = target === 'beat' ? 1 : input.mix.beatGain;
    src.connect(g).connect(master);
    src.start(0);
  }

  if (includeVocal && clipLen > 0.01) {
    const chain = buildVocalChain(ctx, input.fx, input.bpm);
    const g = ctx.createGain();
    g.gain.value = input.clip.gain;
    const pan = ctx.createStereoPanner();
    pan.pan.value = input.clip.pan;
    const src = ctx.createBufferSource();
    src.buffer = input.vocal!;
    src.connect(chain.input);
    chain.output.connect(g).connect(pan).connect(master);
    const startAt = Math.max(0, input.clip.offsetSec);
    const bufOffset = input.clip.trimStartSec + Math.max(0, -input.clip.offsetSec);
    src.start(startAt, Math.max(0, bufOffset), clipLen);
  }

  return ctx.startRendering();
}

/** Варispeed-рендер: скорость и тональность меняются вместе (как slowed/sped up версии). */
export async function renderVarispeed(buffer: AudioBuffer, rate: number): Promise<AudioBuffer> {
  if (Math.abs(rate - 1) < 1e-6) return buffer;
  const sr = buffer.sampleRate;
  const outLen = Math.ceil(buffer.length / rate) + Math.ceil(sr * 0.1);
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, outLen, sr);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  src.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

export type AudioFormat = 'wav16' | 'wav24' | 'mp3-192' | 'mp3-320';

/** Кодирование в воркере (MP3 — тяжёлое, интерфейс не блокируется). */
export function encodeBuffer(buffer: AudioBuffer, format: AudioFormat): Promise<Blob> {
  const input = audioBufferToWavInput(buffer);
  return new Promise((resolve, reject) => {
    const worker = new EncodeWorker();
    const id = Date.now();
    worker.onmessage = (e: MessageEvent) => {
      worker.terminate();
      if (e.data.ok) resolve(new Blob([e.data.payload], { type: e.data.mime }));
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage(
      { id, format, channels: input.channels, sampleRate: input.sampleRate },
      input.channels.map((c) => c.buffer),
    );
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const VERSION_RATES = {
  original: 1,
  slowed1: 0.9,
  slowed2: 0.8,
  sped1: 1.12,
  sped2: 1.25,
} as const;

export type VersionId = keyof typeof VERSION_RATES;

export const VERSION_LABELS: Record<VersionId, string> = {
  original: 'Original',
  slowed1: 'Slowed',
  slowed2: 'Slowed+',
  sped1: 'Sped Up',
  sped2: 'Sped Up+',
};
