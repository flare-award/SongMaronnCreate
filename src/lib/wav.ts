/** Кодирование PCM → WAV (16/24 бит) без потерь. Чистые функции. */

export interface WavInput {
  channels: Float32Array[];
  sampleRate: number;
}

function clamp(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

export function encodeWav(input: WavInput, bitDepth: 16 | 24 = 16): ArrayBuffer {
  const { channels, sampleRate } = input;
  const numCh = channels.length;
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const v = clamp(channels[ch][i]);
      if (bitDepth === 16) {
        view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        off += 2;
      } else {
        const iv = Math.round(v < 0 ? v * 0x800000 : v * 0x7fffff);
        view.setUint8(off, iv & 0xff);
        view.setUint8(off + 1, (iv >> 8) & 0xff);
        view.setUint8(off + 2, (iv >> 16) & 0xff);
        off += 3;
      }
    }
  }
  return buffer;
}

/** Простое декодирование WAV (PCM 16/24/32f) — для тестов и запасных путей. */
export function decodeWav(buffer: ArrayBuffer): WavInput {
  const view = new DataView(buffer);
  const readStr = (off: number, len: number) => {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
    return s;
  };
  if (readStr(0, 4) !== 'RIFF' || readStr(8, 4) !== 'WAVE') throw new Error('Not a WAV file');

  let off = 12;
  let fmt: { channels: number; sampleRate: number; bitDepth: number; format: number } | null = null;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= view.byteLength) {
    const id = readStr(off, 4);
    const size = view.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(off + 8, true),
        channels: view.getUint16(off + 10, true),
        sampleRate: view.getUint32(off + 12, true),
        bitDepth: view.getUint16(off + 22, true),
      };
    } else if (id === 'data') {
      dataOff = off + 8;
      dataLen = size;
    }
    off += 8 + size + (size % 2);
  }
  if (!fmt || dataOff < 0) throw new Error('Malformed WAV');
  const bytesPer = fmt.bitDepth / 8;
  const frames = Math.floor(dataLen / (bytesPer * fmt.channels));
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  let p = dataOff;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < fmt.channels; ch++) {
      let v: number;
      if (fmt.bitDepth === 16) {
        v = view.getInt16(p, true) / 0x8000;
        p += 2;
      } else if (fmt.bitDepth === 24) {
        let iv = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getUint8(p + 2) << 16);
        if (iv & 0x800000) iv |= ~0xffffff;
        v = iv / 0x800000;
        p += 3;
      } else if (fmt.bitDepth === 32 && fmt.format === 3) {
        v = view.getFloat32(p, true);
        p += 4;
      } else {
        throw new Error(`Unsupported bit depth ${fmt.bitDepth}`);
      }
      channels[ch][i] = v;
    }
  }
  return { channels, sampleRate: fmt.sampleRate };
}

export function audioBufferToWavInput(buf: AudioBuffer): WavInput {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    channels.push(buf.getChannelData(ch).slice());
  }
  return { channels, sampleRate: buf.sampleRate };
}
