/** Кодирование в MP3 через lamejs (чистый JS LAME-энкодер). */
import { Mp3Encoder } from '@breezystack/lamejs';
import type { WavInput } from './wav';

export function encodeMp3(input: WavInput, kbps: 192 | 320 = 320): Uint8Array {
  const { channels, sampleRate } = input;
  const numCh = Math.min(2, channels.length);
  const encoder = new Mp3Encoder(numCh, sampleRate, kbps);
  const frames = channels[0].length;
  const block = 1152;
  const left = new Int16Array(block);
  const right = new Int16Array(block);
  const chunks: Uint8Array[] = [];

  const toInt16 = (v: number) => {
    const c = Math.max(-1, Math.min(1, v));
    return c < 0 ? c * 0x8000 : c * 0x7fff;
  };

  for (let i = 0; i < frames; i += block) {
    const n = Math.min(block, frames - i);
    for (let j = 0; j < n; j++) {
      left[j] = toInt16(channels[0][i + j]);
      if (numCh === 2) right[j] = toInt16(channels[1][i + j]);
    }
    const l = n === block ? left : left.subarray(0, n);
    const r = n === block ? right : right.subarray(0, n);
    const mp3buf = numCh === 2 ? encoder.encodeBuffer(l, r) : encoder.encodeBuffer(l);
    if (mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
  }
  const end = encoder.flush();
  if (end.length > 0) chunks.push(new Uint8Array(end));

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
