/**
 * Запись микрофона без потерь: AudioWorklet собирает сырые Float32 PCM-чанки
 * на нативной частоте дискретизации устройства. Никакого MediaRecorder/сжатия.
 */
import { getAudioContext } from './context';
import { encodeWav } from '../lib/wav';

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0].length > 0) {
      // отправляем копии каналов
      this.port.postMessage(input.map((ch) => ch.slice()));
    }
    return true;
  }
}
registerProcessor('pcm-capture', PcmCaptureProcessor);
`;

let workletLoaded: WeakSet<AudioContext> = new WeakSet();

async function ensureWorklet(ctx: AudioContext): Promise<void> {
  if (workletLoaded.has(ctx)) return;
  const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(url);
    workletLoaded.add(ctx);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface RecorderResult {
  buffer: AudioBuffer;
  wavBlob: Blob;
  /** время старта записи в clock AudioContext */
  startedAtCtxTime: number;
}

export interface MicInfo {
  deviceId: string;
  label: string;
}

export async function listMicrophones(): Promise<MicInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Микрофон ${i + 1}` }));
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private chunks: Float32Array[][] = [];
  private numChannels = 1;
  private recording = false;
  private startCtxTime = 0;
  private inputGainValue = 1;
  private gainNode: GainNode | null = null;

  /** открыть микрофон (запросить доступ), не начиная запись — для мониторинга уровня */
  async open(deviceId?: string): Promise<void> {
    this.close();
    const ctx = getAudioContext();
    await ensureWorklet(ctx);
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 1 },
      },
    });
    this.source = ctx.createMediaStreamSource(this.stream);
    this.gainNode = ctx.createGain();
    this.gainNode.gain.value = this.inputGainValue;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.worklet = new AudioWorkletNode(ctx, 'pcm-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
    });
    this.worklet.port.onmessage = (e: MessageEvent<Float32Array[]>) => {
      if (!this.recording) return;
      this.chunks.push(e.data);
      this.numChannels = e.data.length;
    };
    this.source.connect(this.gainNode);
    this.gainNode.connect(this.analyser);
    this.gainNode.connect(this.worklet);
    // worklet обязан быть в активном графе, иначе process() не вызывается;
    // нулевой гейн исключает мониторинг в колонки (защита от фидбэка)
    this.silent = ctx.createGain();
    this.silent.gain.value = 0;
    this.worklet.connect(this.silent).connect(ctx.destination);
  }
  private silent: GainNode | null = null;

  get isOpen(): boolean {
    return this.stream !== null;
  }

  setInputGain(v: number) {
    this.inputGainValue = v;
    if (this.gainNode) this.gainNode.gain.value = v;
  }

  /** текущий уровень входа 0..1 (для индикатора) */
  getLevel(): number {
    if (!this.analyser) return 0;
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data as Float32Array<ArrayBuffer>);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    return Math.min(1, peak);
  }

  getWaveform(target: Float32Array): void {
    this.analyser?.getFloatTimeDomainData(target as Float32Array<ArrayBuffer>);
  }

  /** начать накопление PCM; возвращает контекстное время старта */
  start(): number {
    this.chunks = [];
    this.recording = true;
    this.startCtxTime = getAudioContext().currentTime;
    return this.startCtxTime;
  }

  get startedAt(): number {
    return this.startCtxTime;
  }

  get recordedSeconds(): number {
    if (!this.recording) return 0;
    return getAudioContext().currentTime - this.startCtxTime;
  }

  /** остановить запись и собрать результат */
  async stop(): Promise<RecorderResult> {
    this.recording = false;
    const ctx = getAudioContext();
    const sampleRate = ctx.sampleRate;
    const chunks = this.chunks;
    this.chunks = [];

    const numCh = Math.max(1, Math.min(2, this.numChannels));
    const totalFrames = chunks.reduce((s, c) => s + (c[0]?.length ?? 0), 0);
    const channels: Float32Array[] = Array.from({ length: numCh }, () => new Float32Array(totalFrames));
    let off = 0;
    for (const c of chunks) {
      const len = c[0]?.length ?? 0;
      for (let ch = 0; ch < numCh; ch++) {
        channels[ch].set(c[Math.min(ch, c.length - 1)] ?? new Float32Array(len), off);
      }
      off += len;
    }

    const buffer = ctx.createBuffer(numCh, Math.max(1, totalFrames), sampleRate);
    for (let ch = 0; ch < numCh; ch++) buffer.copyToChannel(channels[ch] as Float32Array<ArrayBuffer>, ch);
    const wavBlob = new Blob([encodeWav({ channels, sampleRate }, 16)], { type: 'audio/wav' });
    return { buffer, wavBlob, startedAtCtxTime: this.startCtxTime };
  }

  close(): void {
    this.recording = false;
    this.worklet?.port.close();
    this.worklet?.disconnect();
    this.silent?.disconnect();
    this.silent = null;
    this.source?.disconnect();
    this.gainNode?.disconnect();
    this.analyser?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = null;
    this.worklet = null;
    this.analyser = null;
    this.gainNode = null;
    this.chunks = [];
  }
}
