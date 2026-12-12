/**
 * Цепочка обработки вокала (работает и в реальном времени, и в OfflineAudioContext):
 * EQ (hi-pass, low-shelf, mud, presence, air) → компрессор → delay-send → reverb-send.
 * Гейт/де-эссер/питч-коррекция выполняются офлайн в воркере (vocaldsp) до цепочки.
 */
import type { PreprocessSettings } from '../lib/vocaldsp';
import { DEFAULT_PREPROCESS } from '../lib/vocaldsp';

export interface VocalFxSettings {
  preset: string;
  eq: {
    lowCutHz: number; // 60..300
    lowDb: number; // шельф 250 Гц
    mudDb: number; // пик 450 Гц
    presenceDb: number; // пик 3.2 кГц
    airDb: number; // шельф 11 кГц
  };
  compressor: {
    amount: number; // 0..1 → threshold/ratio
    makeupDb: number;
  };
  reverb: {
    mix: number; // 0..1 send
    size: number; // 0..1 → длина IR
    predelayMs: number;
  };
  delay: {
    mix: number; // 0..1
    division: '1/4' | '1/8' | '1/8d';
    feedback: number; // 0..0.8
  };
  preprocess: PreprocessSettings;
}

export const VOCAL_PRESETS: Record<string, VocalFxSettings> = {
  Clean: {
    preset: 'Clean',
    eq: { lowCutHz: 90, lowDb: 0, mudDb: -1, presenceDb: 1, airDb: 1 },
    compressor: { amount: 0.25, makeupDb: 2 },
    reverb: { mix: 0.1, size: 0.3, predelayMs: 20 },
    delay: { mix: 0, division: '1/8', feedback: 0.25 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -50 }, deesser: { enabled: true, amount: 0.3 } },
  },
  Studio: {
    preset: 'Studio',
    eq: { lowCutHz: 100, lowDb: -1, mudDb: -2.5, presenceDb: 2.5, airDb: 2 },
    compressor: { amount: 0.5, makeupDb: 4 },
    reverb: { mix: 0.14, size: 0.4, predelayMs: 30 },
    delay: { mix: 0.08, division: '1/8', feedback: 0.3 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -48 }, deesser: { enabled: true, amount: 0.5 } },
  },
  Warm: {
    preset: 'Warm',
    eq: { lowCutHz: 80, lowDb: 2.5, mudDb: 0, presenceDb: -0.5, airDb: -1 },
    compressor: { amount: 0.4, makeupDb: 3 },
    reverb: { mix: 0.16, size: 0.5, predelayMs: 25 },
    delay: { mix: 0.05, division: '1/4', feedback: 0.25 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -50 }, deesser: { enabled: true, amount: 0.35 } },
  },
  Bright: {
    preset: 'Bright',
    eq: { lowCutHz: 120, lowDb: -1.5, mudDb: -2, presenceDb: 3.5, airDb: 4 },
    compressor: { amount: 0.45, makeupDb: 3.5 },
    reverb: { mix: 0.15, size: 0.35, predelayMs: 20 },
    delay: { mix: 0.1, division: '1/8', feedback: 0.3 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -48 }, deesser: { enabled: true, amount: 0.55 } },
  },
  Deep: {
    preset: 'Deep',
    eq: { lowCutHz: 70, lowDb: 3.5, mudDb: 1, presenceDb: 0.5, airDb: -0.5 },
    compressor: { amount: 0.55, makeupDb: 4 },
    reverb: { mix: 0.2, size: 0.65, predelayMs: 40 },
    delay: { mix: 0.08, division: '1/4', feedback: 0.35 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -52 }, deesser: { enabled: true, amount: 0.3 } },
  },
  Pop: {
    preset: 'Pop',
    eq: { lowCutHz: 110, lowDb: 0, mudDb: -3, presenceDb: 3, airDb: 3.5 },
    compressor: { amount: 0.65, makeupDb: 5 },
    reverb: { mix: 0.18, size: 0.45, predelayMs: 35 },
    delay: { mix: 0.14, division: '1/8d', feedback: 0.35 },
    preprocess: {
      gate: { enabled: true, thresholdDb: -48 },
      deesser: { enabled: true, amount: 0.5 },
      pitchCorrection: { enabled: true, strength: 0.6, key: { tonic: 9, mode: 'minor' } },
    },
  },
  Rap: {
    preset: 'Rap',
    eq: { lowCutHz: 100, lowDb: 1, mudDb: -2, presenceDb: 2.5, airDb: 1.5 },
    compressor: { amount: 0.75, makeupDb: 6 },
    reverb: { mix: 0.07, size: 0.25, predelayMs: 15 },
    delay: { mix: 0.1, division: '1/8', feedback: 0.3 },
    preprocess: { ...DEFAULT_PREPROCESS, gate: { enabled: true, thresholdDb: -45 }, deesser: { enabled: true, amount: 0.45 } },
  },
};

export const DEFAULT_VOCAL_FX: VocalFxSettings = VOCAL_PRESETS.Studio;

/* ------------------------------ Построение цепочки ------------------------------ */

export interface VocalChainNodes {
  input: AudioNode;
  output: AudioNode;
  dispose: () => void;
}

const irCache = new Map<string, AudioBuffer>();

function makeIR(ctx: BaseAudioContext, size: number): AudioBuffer {
  const seconds = 0.4 + size * 3.2;
  const keyStr = `${ctx.sampleRate}:${Math.round(seconds * 10)}`;
  // кэш только для живого контекста; оффлайн создаёт свой
  const cached = irCache.get(keyStr);
  if (cached && cached.sampleRate === ctx.sampleRate) return cached;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 777777;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = (seed / 2147483648 - 1) * Math.pow(1 - i / len, 2.4);
    }
  }
  irCache.set(keyStr, buf);
  return buf;
}

function delaySeconds(division: VocalFxSettings['delay']['division'], bpm: number): number {
  const beat = 60 / bpm;
  switch (division) {
    case '1/4': return beat;
    case '1/8': return beat / 2;
    case '1/8d': return beat * 0.75;
  }
}

export function buildVocalChain(
  ctx: BaseAudioContext,
  s: VocalFxSettings,
  bpm: number,
): VocalChainNodes {
  const input = ctx.createGain();
  const dry = ctx.createGain();

  // EQ
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = s.eq.lowCutHz;
  hp.Q.value = 0.7;
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = 250;
  low.gain.value = s.eq.lowDb;
  const mud = ctx.createBiquadFilter();
  mud.type = 'peaking';
  mud.frequency.value = 450;
  mud.Q.value = 1.1;
  mud.gain.value = s.eq.mudDb;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 0.9;
  presence.gain.value = s.eq.presenceDb;
  const air = ctx.createBiquadFilter();
  air.type = 'highshelf';
  air.frequency.value = 11000;
  air.gain.value = s.eq.airDb;

  // Компрессор
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -8 - s.compressor.amount * 24; // 0→-8, 1→-32
  comp.knee.value = 6;
  comp.ratio.value = 2 + s.compressor.amount * 8;
  comp.attack.value = 0.004;
  comp.release.value = 0.12;
  const makeup = ctx.createGain();
  makeup.gain.value = Math.pow(10, s.compressor.makeupDb / 20);

  const post = ctx.createGain(); // точка съёма для сендов
  const out = ctx.createGain();

  input.connect(hp).connect(low).connect(mud).connect(presence).connect(air).connect(comp).connect(makeup).connect(post);
  post.connect(dry).connect(out);

  const disposers: (() => void)[] = [];

  // Delay send
  if (s.delay.mix > 0.001) {
    const send = ctx.createGain();
    send.gain.value = s.delay.mix * 0.8;
    const delay = ctx.createDelay(2.5);
    delay.delayTime.value = Math.min(2.4, delaySeconds(s.delay.division, bpm));
    const fb = ctx.createGain();
    fb.gain.value = Math.min(0.8, s.delay.feedback);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 4500;
    const wet = ctx.createGain();
    wet.gain.value = 1;
    post.connect(send).connect(delay);
    delay.connect(tone).connect(fb).connect(delay);
    tone.connect(wet).connect(out);
    disposers.push(() => {
      send.disconnect(); delay.disconnect(); fb.disconnect(); tone.disconnect(); wet.disconnect();
    });
  }

  // Reverb send
  if (s.reverb.mix > 0.001) {
    const send = ctx.createGain();
    send.gain.value = s.reverb.mix * 1.1;
    const pre = ctx.createDelay(0.3);
    pre.delayTime.value = s.reverb.predelayMs / 1000;
    const conv = ctx.createConvolver();
    conv.buffer = makeIR(ctx, s.reverb.size);
    const wet = ctx.createGain();
    wet.gain.value = 1;
    post.connect(send).connect(pre).connect(conv).connect(wet).connect(out);
    disposers.push(() => {
      send.disconnect(); pre.disconnect(); conv.disconnect(); wet.disconnect();
    });
  }

  return {
    input,
    output: out,
    dispose: () => {
      input.disconnect(); hp.disconnect(); low.disconnect(); mud.disconnect();
      presence.disconnect(); air.disconnect(); comp.disconnect(); makeup.disconnect();
      post.disconnect(); dry.disconnect(); out.disconnect();
      disposers.forEach((d) => d());
    },
  };
}
