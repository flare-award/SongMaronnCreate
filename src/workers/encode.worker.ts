/// <reference lib="webworker" />
/** Кодирование WAV/MP3 в отдельном потоке — экспорт не замораживает интерфейс. */
import { encodeWav } from '../lib/wav';
import { encodeMp3 } from '../lib/mp3';

interface EncodeRequest {
  id: number;
  format: 'wav16' | 'wav24' | 'mp3-192' | 'mp3-320';
  channels: Float32Array[];
  sampleRate: number;
}

self.onmessage = (e: MessageEvent<EncodeRequest>) => {
  const { id, format, channels, sampleRate } = e.data;
  try {
    let payload: ArrayBuffer;
    let mime: string;
    if (format === 'wav16' || format === 'wav24') {
      payload = encodeWav({ channels, sampleRate }, format === 'wav16' ? 16 : 24);
      mime = 'audio/wav';
    } else {
      const mp3 = encodeMp3({ channels, sampleRate }, format === 'mp3-192' ? 192 : 320);
      payload = mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength) as ArrayBuffer;
      mime = 'audio/mpeg';
    }
    (self as unknown as Worker).postMessage({ id, ok: true, payload, mime }, { transfer: [payload] });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
