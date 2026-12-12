/** Общий AudioContext приложения (ленивая инициализация по жесту пользователя). */

let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export async function decodeBlob(blob: Blob): Promise<AudioBuffer> {
  const ab = await blob.arrayBuffer();
  return getAudioContext().decodeAudioData(ab);
}

/** Моно-даунмикс и ресемплинг для анализа (offline, не грузит UI). */
export async function toMonoResampled(buffer: AudioBuffer, targetRate = 16000): Promise<Float32Array> {
  const frames = Math.ceil((buffer.duration + 0.05) * targetRate);
  const off = new OfflineAudioContext(1, frames, targetRate);
  const src = off.createBufferSource();
  src.buffer = buffer;
  src.connect(off.destination);
  src.start(0);
  const rendered = await off.startRendering();
  return rendered.getChannelData(0).slice();
}
