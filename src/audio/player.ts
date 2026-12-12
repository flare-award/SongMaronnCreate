/**
 * Транспорт проекта: синхронное воспроизведение бита и вокала,
 * seek, скорость (varispeed-версии Slowed/Sped Up), громкости, панорама,
 * обрезка и смещение вокального клипа. Всё планируется на одной временной
 * шкале AudioContext — рассинхрон исключён.
 */
import { getAudioContext } from './context';
import { buildVocalChain, type VocalFxSettings } from './vocalChain';

export interface VocalClip {
  /** позиция клипа на таймлайне трека, сек (может быть < 0 — компенсация задержки) */
  offsetSec: number;
  /** обрезка начала внутри записи, сек */
  trimStartSec: number;
  /** обрезка конца внутри записи, сек (0 = до конца) */
  trimEndSec: number;
  gain: number; // 0..1.5
  pan: number; // -1..1
  muted: boolean;
}

export const DEFAULT_CLIP: VocalClip = {
  offsetSec: 0,
  trimStartSec: 0,
  trimEndSec: 0,
  gain: 1,
  pan: 0,
  muted: false,
};

export interface MixSettings {
  beatGain: number;
  masterGain: number;
}

export const DEFAULT_MIX: MixSettings = { beatGain: 0.9, masterGain: 1 };

export class Transport {
  private beatBuffer: AudioBuffer | null = null;
  private vocalBuffer: AudioBuffer | null = null; // уже предобработанный (гейт/деэсс/тюн)
  private fx: VocalFxSettings | null = null;
  private clip: VocalClip = { ...DEFAULT_CLIP };
  private mix: MixSettings = { ...DEFAULT_MIX };
  private bpm = 140;
  private rate = 1;
  private vocalBypass = false;

  private playing = false;
  private startPos = 0; // позиция (сек исходной шкалы) на момент старта
  private startCtxTime = 0;
  private sources: AudioBufferSourceNode[] = [];
  private liveNodes: { dispose: () => void }[] = [];
  private beatGainNode: GainNode | null = null;
  private vocalGainNode: GainNode | null = null;
  private masterNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  onEnded: (() => void) | null = null;

  setBeat(buffer: AudioBuffer | null) {
    this.beatBuffer = buffer;
    this.restartIfPlaying();
  }
  setVocal(buffer: AudioBuffer | null) {
    this.vocalBuffer = buffer;
    this.restartIfPlaying();
  }
  setFx(fx: VocalFxSettings, bpm: number) {
    this.fx = fx;
    this.bpm = bpm;
    this.restartIfPlaying();
  }
  setClip(clip: VocalClip) {
    const needRestart =
      this.clip.offsetSec !== clip.offsetSec ||
      this.clip.trimStartSec !== clip.trimStartSec ||
      this.clip.trimEndSec !== clip.trimEndSec ||
      this.clip.muted !== clip.muted;
    this.clip = { ...clip };
    if (needRestart) this.restartIfPlaying();
    else {
      if (this.vocalGainNode) this.vocalGainNode.gain.value = clip.muted ? 0 : clip.gain;
      // пан обновится при рестарте; живое обновление ниже
      this.panNode && (this.panNode.pan.value = clip.pan);
    }
  }
  private panNode: StereoPannerNode | null = null;

  setMix(mix: MixSettings) {
    this.mix = { ...mix };
    if (this.beatGainNode) this.beatGainNode.gain.value = mix.beatGain;
    if (this.masterNode) this.masterNode.gain.value = mix.masterGain;
  }
  setVocalBypass(b: boolean) {
    if (this.vocalBypass === b) return;
    this.vocalBypass = b;
    this.restartIfPlaying();
  }

  /** скорость (варispeed): 1 = оригинал; меняет и темп, и тональность */
  setRate(rate: number) {
    if (this.rate === rate) return;
    const pos = this.position;
    this.rate = rate;
    if (this.playing) {
      this.stopSources();
      this.scheduleFrom(pos);
    }
  }

  get currentRate(): number {
    return this.rate;
  }

  /** длительность трека (сек, исходная шкала) */
  get duration(): number {
    const beat = this.beatBuffer?.duration ?? 0;
    const clipLen = this.vocalClipLength;
    const vocalEnd = this.clip.offsetSec + clipLen;
    return Math.max(beat, vocalEnd, 1);
  }

  get vocalClipLength(): number {
    if (!this.vocalBuffer) return 0;
    const end = this.clip.trimEndSec > 0 ? this.clip.trimEndSec : this.vocalBuffer.duration;
    return Math.max(0, end - this.clip.trimStartSec);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** контекстное время последнего старта воспроизведения (для синхронизации записи вокала) */
  get lastStartCtxTime(): number {
    return this.startCtxTime;
  }

  get position(): number {
    if (!this.playing) return this.startPos;
    const ctx = getAudioContext();
    return Math.min(this.duration, this.startPos + (ctx.currentTime - this.startCtxTime) * this.rate);
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyserNode;
  }

  play(fromSec?: number) {
    const pos = fromSec ?? this.startPos;
    this.stopSources();
    this.scheduleFrom(Math.max(0, Math.min(pos, this.duration - 0.01)));
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.startPos = this.position;
    this.stopSources();
    this.playing = false;
  }

  seek(sec: number) {
    const clamped = Math.max(0, Math.min(sec, this.duration));
    if (this.playing) {
      this.stopSources();
      this.scheduleFrom(clamped);
    } else {
      this.startPos = clamped;
    }
  }

  stop() {
    this.stopSources();
    this.playing = false;
    this.startPos = 0;
  }

  private restartIfPlaying() {
    if (this.playing) {
      const pos = this.position;
      this.stopSources();
      this.scheduleFrom(pos);
    }
  }

  private stopSources() {
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    for (const s of this.sources) {
      try { s.stop(); } catch { /* уже остановлен */ }
      try { s.disconnect(); } catch { /* noop */ }
    }
    this.sources = [];
    for (const n of this.liveNodes) n.dispose();
    this.liveNodes = [];
    this.beatGainNode = null;
    this.vocalGainNode = null;
    this.panNode = null;
    this.masterNode = null;
    this.analyserNode = null;
  }

  private scheduleFrom(pos: number) {
    const ctx = getAudioContext();
    const t0 = ctx.currentTime + 0.06;
    this.startPos = pos;
    this.startCtxTime = t0;

    const master = ctx.createGain();
    master.gain.value = this.mix.masterGain;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.82;
    master.connect(analyser).connect(ctx.destination);
    this.masterNode = master;
    this.analyserNode = analyser;
    this.liveNodes.push({ dispose: () => { master.disconnect(); analyser.disconnect(); } });

    // Бит
    if (this.beatBuffer && pos < this.beatBuffer.duration) {
      const src = ctx.createBufferSource();
      src.buffer = this.beatBuffer;
      src.playbackRate.value = this.rate;
      const g = ctx.createGain();
      g.gain.value = this.mix.beatGain;
      src.connect(g).connect(master);
      src.start(t0, pos);
      this.sources.push(src);
      this.beatGainNode = g;
      this.liveNodes.push({ dispose: () => g.disconnect() });
    }

    // Вокал
    if (this.vocalBuffer && !this.clip.muted && this.fx) {
      const clipLen = this.vocalClipLength;
      const clipStart = this.clip.offsetSec;
      const clipEnd = clipStart + clipLen;
      if (clipLen > 0.01 && pos < clipEnd) {
        const chain = this.vocalBypass
          ? null
          : buildVocalChain(ctx, this.fx, this.bpm);
        const g = ctx.createGain();
        g.gain.value = this.clip.gain;
        const pan = ctx.createStereoPanner();
        pan.pan.value = this.clip.pan;
        const src = ctx.createBufferSource();
        src.buffer = this.vocalBuffer;
        src.playbackRate.value = this.rate;

        if (chain) {
          src.connect(chain.input);
          chain.output.connect(g);
          this.liveNodes.push({ dispose: chain.dispose });
        } else {
          src.connect(g);
        }
        g.connect(pan).connect(master);
        this.liveNodes.push({ dispose: () => { g.disconnect(); pan.disconnect(); } });

        const bufStart = this.clip.trimStartSec + Math.max(0, pos - clipStart);
        const remaining = clipEnd - Math.max(pos, clipStart);
        const when = pos >= clipStart ? t0 : t0 + (clipStart - pos) / this.rate;
        src.start(when, Math.max(0, bufStart), Math.max(0.01, remaining));
        this.sources.push(src);
        this.vocalGainNode = g;
        this.panNode = pan;
      }
    }

    // авто-стоп в конце
    const remainSec = (this.duration - pos) / this.rate;
    this.endTimer = setTimeout(() => {
      if (this.playing) {
        this.pause();
        this.startPos = 0;
        this.onEnded?.();
      }
    }, Math.max(50, remainSec * 1000 + 120));
  }
}

export const transport = new Transport();
