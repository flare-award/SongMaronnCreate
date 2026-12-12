/**
 * Синтез инструментов на Web Audio (работает и в OfflineAudioContext).
 * Ни одного сэмпла — всё генерируется: 808, кики, снейры, хэты, пэды, беллы, плаки.
 */
import { midiToFreq } from '../lib/theory';

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

export function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    const len = ctx.sampleRate * 2;
    buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = (seed / 2147483648 - 1) * 0.999;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

function makeSaturator(ctx: BaseAudioContext, amount: number): WaveShaperNode {
  const ws = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * (1 + amount * 4)) / Math.tanh(1 + amount * 4);
  }
  ws.curve = curve;
  ws.oversample = '2x';
  return ws;
}

function env(ctx: BaseAudioContext, t: number, a: number, peak: number, decay: number, sustainLevel = 0, end?: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + Math.max(0.001, a));
  if (sustainLevel > 0 && end !== undefined) {
    g.gain.setTargetAtTime(peak * sustainLevel, t + a, decay / 3);
    g.gain.setTargetAtTime(0.0001, end, 0.04);
  } else {
    g.gain.setTargetAtTime(0.0001, t + a, decay / 4);
  }
  return g;
}

/* ------------------------------ Ударные ------------------------------ */

export function playKick(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(160, t);
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.045);
  osc.frequency.exponentialRampToValueAtTime(36, t + 0.2);
  const g = env(ctx, t, 0.002, vel, 0.5);
  const sat = makeSaturator(ctx, 0.4);
  osc.connect(g).connect(sat).connect(dest);
  // клик
  const click = ctx.createBufferSource();
  click.buffer = getNoiseBuffer(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1200;
  const cg = env(ctx, t, 0.001, vel * 0.35, 0.025);
  click.connect(hp).connect(cg).connect(dest);
  osc.start(t); osc.stop(t + 0.6);
  click.start(t, 0.1, 0.03);
}

export function playSnare(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2400;
  bp.Q.value = 0.6;
  const ng = env(ctx, t, 0.001, vel * 0.8, 0.22);
  noise.connect(bp).connect(ng).connect(dest);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(210, t);
  osc.frequency.exponentialRampToValueAtTime(150, t + 0.08);
  const og = env(ctx, t, 0.001, vel * 0.5, 0.1);
  osc.connect(og).connect(dest);
  noise.start(t, 0.3, 0.3);
  osc.start(t); osc.stop(t + 0.25);
}

export function playClap(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  for (let i = 0; i < 3; i++) {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400 + i * 300;
    bp.Q.value = 1.6;
    const tt = t + i * 0.011;
    const g = env(ctx, tt, 0.001, vel * (i === 2 ? 0.85 : 0.4), i === 2 ? 0.28 : 0.05);
    noise.connect(bp).connect(g).connect(dest);
    noise.start(tt, 0.5 + i * 0.07, 0.35);
  }
}

export function playHat(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number, open = false) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7800;
  const peak = ctx.createBiquadFilter();
  peak.type = 'peaking';
  peak.frequency.value = 10000;
  peak.gain.value = 4;
  const g = env(ctx, t, 0.001, vel * 0.5, open ? 0.35 : 0.045);
  noise.connect(hp).connect(peak).connect(g).connect(dest);
  noise.start(t, 0.8, open ? 0.5 : 0.08);
}

export function playRim(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.value = 820;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1700;
  bp.Q.value = 3;
  const g = env(ctx, t, 0.001, vel * 0.6, 0.035);
  osc.connect(bp).connect(g).connect(dest);
  osc.start(t); osc.stop(t + 0.08);
}

export function playShaker(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 5600;
  bp.Q.value = 1.2;
  const g = env(ctx, t, 0.015, vel * 0.35, 0.07);
  noise.connect(bp).connect(g).connect(dest);
  noise.start(t, 1.2, 0.12);
}

/* ------------------------------ Бас ------------------------------ */

export function play808(
  ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number,
  midi: number, vel: number, glideToMidi?: number,
) {
  const f = midiToFreq(midi);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(f * 2.2, t);
  osc.frequency.exponentialRampToValueAtTime(f, t + 0.03);
  if (glideToMidi !== undefined && glideToMidi !== midi) {
    osc.frequency.setValueAtTime(f, t + Math.max(0.05, dur - 0.12));
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(glideToMidi), t + dur);
  }
  const sat = makeSaturator(ctx, 0.7);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 900;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.008);
  g.gain.setValueAtTime(vel, t + Math.max(0.02, dur - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
  osc.connect(sat).connect(lp).connect(g).connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.15);
}

export function playRoundBass(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, midi: number, vel: number) {
  const f = midiToFreq(midi);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = f;
  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = f * 0.5;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(600, t);
  lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(0.3, dur));
  const g = env(ctx, t, 0.01, vel * 0.8, dur * 0.8, 0.6, t + dur);
  osc.connect(lp); osc2.connect(lp);
  lp.connect(g).connect(dest);
  osc.start(t); osc.stop(t + dur + 0.2);
  osc2.start(t); osc2.stop(t + dur + 0.2);
}

export function playReese(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, midi: number, vel: number) {
  const f = midiToFreq(midi);
  const g = env(ctx, t, 0.02, vel * 0.5, dur, 0.7, t + dur);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 500;
  for (const det of [-12, 12]) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.detune.value = det;
    o.connect(lp);
    o.start(t); o.stop(t + dur + 0.1);
  }
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.value = f;
  const sg = ctx.createGain();
  sg.gain.value = 0.9;
  sub.connect(sg).connect(g);
  lp.connect(g).connect(dest);
  sub.start(t); sub.stop(t + dur + 0.1);
}

/* ------------------------------ Гармония ------------------------------ */

export type PadFlavor = 'dark' | 'warm' | 'airy' | 'keys' | 'choir';

export function playPad(
  ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number,
  midis: number[], vel: number, flavor: PadFlavor, width: number,
) {
  const out = ctx.createGain();
  out.gain.value = 1;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = flavor === 'dark' ? 950 : flavor === 'warm' ? 1600 : flavor === 'choir' ? 1300 : 2600;
  lp.Q.value = 0.4;
  const g = ctx.createGain();
  const attack = flavor === 'keys' ? 0.01 : 0.35;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vel * 0.3, t + attack);
  g.gain.setValueAtTime(vel * 0.3, t + Math.max(attack, dur - 0.4));
  g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
  lp.connect(g).connect(dest);

  for (let i = 0; i < midis.length; i++) {
    const midi = midis[i];
    const f = midiToFreq(midi);
    const panners: AudioNode[] = [];
    const makePan = (p: number) => {
      const pan = ctx.createStereoPanner();
      pan.pan.value = p * width;
      pan.connect(lp);
      panners.push(pan);
      return pan;
    };
    if (flavor === 'keys') {
      // электропиано: синус + лёгкая 2-я гармоника, короче сустейн
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = f * 2;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.35, t);
      g2.gain.setTargetAtTime(0.05, t, 0.4);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.9, t);
      kg.gain.setTargetAtTime(0.4, t, dur / 2);
      const pan = makePan(i % 2 === 0 ? -0.3 : 0.3);
      o1.connect(kg);
      o2.connect(g2).connect(kg);
      kg.connect(pan);
      o1.start(t); o1.stop(t + dur + 0.3);
      o2.start(t); o2.stop(t + dur + 0.3);
    } else {
      // detuned saw/triangle стек
      const types: OscillatorType[] = flavor === 'airy' ? ['sawtooth', 'triangle'] : ['sawtooth', 'sawtooth'];
      const dets = [-9, 9];
      for (let v = 0; v < 2; v++) {
        const o = ctx.createOscillator();
        o.type = flavor === 'choir' ? 'sawtooth' : types[v];
        o.frequency.value = f;
        o.detune.value = dets[v] + (flavor === 'choir' ? v * 4 : 0);
        const og = ctx.createGain();
        og.gain.value = 0.5;
        const pan = makePan(v === 0 ? -0.5 : 0.5);
        o.connect(og).connect(pan);
        o.start(t); o.stop(t + dur + 0.4);
      }
      if (flavor === 'choir') {
        // формантный намёк: узкий bandpass поверх
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 800;
        bp.Q.value = 2;
        const og = ctx.createGain();
        og.gain.value = 0.4;
        o.connect(bp).connect(og).connect(lp);
        o.start(t); o.stop(t + dur + 0.4);
      }
    }
    void panners;
  }
}

/* ------------------------------ Лиды ------------------------------ */

export type LeadFlavor = 'bell' | 'pluck' | 'saw' | 'flute' | 'keys' | 'darksynth';

export function playLead(
  ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number,
  midi: number, vel: number, flavor: LeadFlavor,
) {
  const f = midiToFreq(midi);
  switch (flavor) {
    case 'bell': {
      // FM-колокольчик (Aarne-эстетика): ratio 3.5, быстрый спад модулятора
      const mod = ctx.createOscillator();
      mod.frequency.value = f * 3.5;
      const modG = ctx.createGain();
      modG.gain.setValueAtTime(f * 2.2, t);
      modG.gain.setTargetAtTime(f * 0.1, t, 0.12);
      const car = ctx.createOscillator();
      car.type = 'sine';
      car.frequency.value = f;
      mod.connect(modG).connect(car.frequency);
      const g = env(ctx, t, 0.002, vel * 0.5, Math.max(0.7, dur));
      car.connect(g).connect(dest);
      mod.start(t); mod.stop(t + dur + 1.2);
      car.start(t); car.stop(t + dur + 1.2);
      break;
    }
    case 'pluck': {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = 'square';
      o2.frequency.value = f;
      o2.detune.value = 8;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(14000, f * 9), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 1.3), t + 0.16);
      lp.Q.value = 2.5;
      const g = env(ctx, t, 0.002, vel * 0.4, Math.max(0.35, dur * 0.7));
      const g2 = ctx.createGain();
      g2.gain.value = 0.4;
      o.connect(lp);
      o2.connect(g2).connect(lp);
      lp.connect(g).connect(dest);
      o.start(t); o.stop(t + dur + 0.6);
      o2.start(t); o2.stop(t + dur + 0.6);
      break;
    }
    case 'saw': {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1200, t);
      lp.frequency.linearRampToValueAtTime(3800, t + Math.min(0.3, dur / 2));
      const g = env(ctx, t, 0.02, vel * 0.3, dur, 0.75, t + dur);
      for (const det of [-10, 0, 10]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(lp);
        o.start(t); o.stop(t + dur + 0.3);
      }
      lp.connect(g).connect(dest);
      break;
    }
    case 'flute': {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const vib = ctx.createOscillator();
      vib.frequency.value = 5.5;
      const vibG = ctx.createGain();
      vibG.gain.value = f * 0.012;
      vib.connect(vibG).connect(o.frequency);
      const o2 = ctx.createOscillator();
      o2.type = 'triangle';
      o2.frequency.value = f * 2;
      const g2 = ctx.createGain();
      g2.gain.value = 0.12;
      const breath = ctx.createBufferSource();
      breath.buffer = getNoiseBuffer(ctx);
      breath.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * 2;
      bp.Q.value = 8;
      const bg = ctx.createGain();
      bg.gain.value = 0.06;
      const g = env(ctx, t, 0.06, vel * 0.45, dur, 0.8, t + dur);
      o.connect(g);
      o2.connect(g2).connect(g);
      breath.connect(bp).connect(bg).connect(g);
      g.connect(dest);
      o.start(t); o.stop(t + dur + 0.25);
      o2.start(t); o2.stop(t + dur + 0.25);
      vib.start(t); vib.stop(t + dur + 0.25);
      breath.start(t); breath.stop(t + dur + 0.25);
      break;
    }
    case 'keys': {
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = f * 2;
      const o3 = ctx.createOscillator();
      o3.type = 'sine';
      o3.frequency.value = f * 14.1;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.4, t);
      g2.gain.setTargetAtTime(0.03, t, 0.3);
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.12, t);
      g3.gain.setTargetAtTime(0.0001, t, 0.03);
      const g = env(ctx, t, 0.003, vel * 0.5, Math.max(0.8, dur));
      o1.connect(g);
      o2.connect(g2).connect(g);
      o3.connect(g3).connect(g);
      g.connect(dest);
      o1.start(t); o1.stop(t + dur + 1);
      o2.start(t); o2.stop(t + dur + 1);
      o3.start(t); o3.stop(t + 0.2);
      break;
    }
    case 'darksynth': {
      // тёмный широкий синт (Kai Angel / Madk1d эстетика)
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(2200, t + 0.08);
      lp.frequency.exponentialRampToValueAtTime(700, t + Math.max(0.3, dur));
      lp.Q.value = 1.2;
      const g = env(ctx, t, 0.01, vel * 0.38, Math.max(0.5, dur * 0.9));
      for (const [det, pan] of [[-14, -0.4], [0, 0], [14, 0.4]] as const) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        const pn = ctx.createStereoPanner();
        pn.pan.value = pan;
        o.connect(pn).connect(lp);
        o.start(t); o.stop(t + dur + 0.5);
      }
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = f / 2;
      const sg = ctx.createGain();
      sg.gain.value = 0.5;
      sub.connect(sg).connect(lp);
      sub.start(t); sub.stop(t + dur + 0.5);
      lp.connect(g).connect(dest);
      break;
    }
  }
}

/* ------------------------------ FX ------------------------------ */

export function playRiser(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, vel: number) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(300, t);
  bp.frequency.exponentialRampToValueAtTime(6500, t + dur);
  bp.Q.value = 1.5;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vel * 0.4, t + dur);
  g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
  noise.connect(bp).connect(g).connect(dest);
  noise.start(t); noise.stop(t + dur + 0.1);
}

export function playImpact(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(8000, t);
  lp.frequency.exponentialRampToValueAtTime(300, t + 0.8);
  const g = env(ctx, t, 0.002, vel * 0.6, 0.9);
  noise.connect(lp).connect(g).connect(dest);
  noise.start(t, 0, 1.2);
}

export function playSubDrop(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number) {
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(70, t);
  o.frequency.exponentialRampToValueAtTime(25, t + 0.9);
  const g = env(ctx, t, 0.01, vel * 0.8, 1);
  o.connect(g).connect(dest);
  o.start(t); o.stop(t + 1.2);
}

export function playCrackle(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, vel: number) {
  const sr = ctx.sampleRate;
  const len = Math.min(Math.floor(dur * sr), sr * 60 * 4);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let seed = 987654321;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const r = seed / 4294967296;
    if (r > 0.9995) d[i] = (r - 0.9995) * 4000 * (seed % 2 === 0 ? 1 : -1) * 0.5;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 6000;
  const g = ctx.createGain();
  g.gain.value = vel;
  src.connect(lp).connect(g).connect(dest);
  src.start(t);
}
