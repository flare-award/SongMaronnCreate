/**
 * Синтез инструментов на Web Audio (работает и в OfflineAudioContext).
 * Ни одного сэмпла — всё генерируется. Тембры задаются палитрой (palette.ts),
 * которая различается от трека к треку.
 */
import { midiToFreq } from '../lib/theory';
import type { BassTone, ClapTone, HatTone, KickTone, SnareTone, PadTone, LeadTone } from './palette';
import type { PadType, LeadType } from './styles';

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

/**
 * Металлический буфер хэта: сумма негармонических квадратных парциалов (как в 808)
 * с примесью шума. Генерируется один раз на рендер из seed палитры.
 */
export function makeHatBuffer(ctx: BaseAudioContext, tone: HatTone, seedIn = 1337): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.7);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let seed = seedIn >>> 0 || 1337;
  const base = 3200 + (tone.ringRatio - 1.3) * 1800;
  const ratios = [1, tone.ringRatio, tone.ringRatio * 1.42, 2.09, tone.ringRatio * 2.9, 3.76];
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let metal = 0;
    for (let k = 0; k < ratios.length; k++) {
      const ph = base * ratios[k] * t;
      metal += Math.sign(Math.sin(2 * Math.PI * ph)) * (1 - k / ratios.length * 0.5);
    }
    metal /= ratios.length;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    d[i] = metal * tone.metallic + noise * (1 - tone.metallic * 0.7);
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

export function playKick(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number, k: KickTone) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(k.f0, t);
  osc.frequency.exponentialRampToValueAtTime(k.f1 * 1.3, t + 0.045);
  osc.frequency.exponentialRampToValueAtTime(k.f1, t + 0.2);
  const g = env(ctx, t, 0.002, vel, k.decay);
  const sat = makeSaturator(ctx, k.sat);
  osc.connect(g).connect(sat).connect(dest);
  const click = ctx.createBufferSource();
  click.buffer = getNoiseBuffer(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1100 + k.click * 900;
  const cg = env(ctx, t, 0.001, vel * k.click * 0.7, 0.025);
  click.connect(hp).connect(cg).connect(dest);
  osc.start(t); osc.stop(t + k.decay + 0.2);
  click.start(t, 0.1, 0.03);
}

export function playSnare(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number, s: SnareTone) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = s.bpFreq;
  bp.Q.value = s.q;
  const ng = env(ctx, t, 0.001, vel * 0.8, s.decay);
  noise.connect(bp).connect(ng).connect(dest);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(s.tone * 1.3, t);
  osc.frequency.exponentialRampToValueAtTime(s.tone * 0.85, t + 0.08);
  const og = env(ctx, t, 0.001, vel * s.toneMix, s.decay * 0.5);
  osc.connect(og).connect(dest);
  noise.start(t, 0.3, s.decay + 0.15);
  osc.start(t); osc.stop(t + s.decay + 0.1);
}

export function playClap(ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number, c: ClapTone) {
  // "тело" клэпа — низ, который делает его жирным, а не игрушечным
  const body = ctx.createBufferSource();
  body.buffer = getNoiseBuffer(ctx);
  const bodyBp = ctx.createBiquadFilter();
  bodyBp.type = 'bandpass';
  bodyBp.frequency.value = 640;
  bodyBp.Q.value = 1.1;
  const bodyG = env(ctx, t + (c.spreadMs / 1000) * (c.bursts - 1), 0.001, vel * 0.42, 0.11);
  body.connect(bodyBp).connect(bodyG).connect(dest);
  body.start(t, 0.9, 0.25);
  for (let i = 0; i < c.bursts; i++) {
    const noise = ctx.createBufferSource();
    noise.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = c.freq + i * 280;
    bp.Q.value = 1.6;
    const last = i === c.bursts - 1;
    const tt = t + i * (c.spreadMs / 1000);
    const g = env(ctx, tt, 0.001, vel * (last ? 0.85 : 0.4), last ? c.decay : 0.05);
    noise.connect(bp).connect(g).connect(dest);
    noise.start(tt, 0.5 + i * 0.07, 0.35);
  }
}

export function playHat(
  ctx: BaseAudioContext, dest: AudioNode, t: number, vel: number,
  h: HatTone, hatBuffer: AudioBuffer, open = false, pan = 0,
) {
  const src = ctx.createBufferSource();
  src.buffer = hatBuffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = h.hpf;
  const peak = ctx.createBiquadFilter();
  peak.type = 'peaking';
  peak.frequency.value = Math.min(16000, h.hpf * 1.4);
  peak.gain.value = 4;
  const dur = open ? h.openDecay : h.decay;
  const g = env(ctx, t, 0.001, vel * 0.5, dur);
  src.connect(hp).connect(peak).connect(g);
  if (pan !== 0) {
    const pn = ctx.createStereoPanner();
    pn.pan.value = pan;
    g.connect(pn).connect(dest);
  } else {
    g.connect(dest);
  }
  src.start(t, 0.05, dur + 0.08);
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
  midi: number, vel: number, b: BassTone, glideToMidi?: number,
) {
  const f = midiToFreq(midi);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(f * (1 + b.punch), t);
  osc.frequency.exponentialRampToValueAtTime(f, t + 0.03);
  if (glideToMidi !== undefined && glideToMidi !== midi) {
    osc.frequency.setValueAtTime(f, t + Math.max(0.05, dur - 0.12));
    osc.frequency.exponentialRampToValueAtTime(midiToFreq(glideToMidi), t + dur);
  }
  const sat = makeSaturator(ctx, b.sat);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = b.cutoff;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vel * (1 - b.subBlend * 0.4), t + 0.008);
  g.gain.setValueAtTime(vel * (1 - b.subBlend * 0.4), t + Math.max(0.02, dur - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + b.release);
  osc.connect(sat).connect(lp).connect(g).connect(dest);
  osc.start(t); osc.stop(t + dur + b.release + 0.1);

  // чистый суб-слой
  if (b.subBlend > 0.05) {
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(f, t);
    if (glideToMidi !== undefined && glideToMidi !== midi) {
      sub.frequency.setValueAtTime(f, t + Math.max(0.05, dur - 0.12));
      sub.frequency.exponentialRampToValueAtTime(midiToFreq(glideToMidi), t + dur);
    }
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.linearRampToValueAtTime(vel * b.subBlend * 0.6, t + 0.012);
    sg.gain.setValueAtTime(vel * b.subBlend * 0.6, t + Math.max(0.02, dur - 0.05));
    sg.gain.exponentialRampToValueAtTime(0.0001, t + dur + b.release);
    sub.connect(sg).connect(dest);
    sub.start(t); sub.stop(t + dur + b.release + 0.1);
  }
  // 2-я гармоника — читаемость на маленьких колонках
  if (b.harmonic > 0.03) {
    const h = ctx.createOscillator();
    h.type = 'sine';
    h.frequency.value = f * 2;
    const hg = env(ctx, t, 0.01, vel * b.harmonic * 0.5, Math.min(0.4, dur));
    h.connect(hg).connect(dest);
    h.start(t); h.stop(t + dur + 0.1);
  }
}

export function playRoundBass(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, midi: number, vel: number, b: BassTone) {
  const f = midiToFreq(midi);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = f;
  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = f * 0.5;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(Math.max(300, b.cutoff * 0.7), t);
  lp.frequency.exponentialRampToValueAtTime(200, t + Math.min(0.3, dur));
  const g = env(ctx, t, 0.01, vel * 0.8, dur * 0.8, 0.6, t + dur);
  osc.connect(lp); osc2.connect(lp);
  lp.connect(g).connect(dest);
  osc.start(t); osc.stop(t + dur + 0.2);
  osc2.start(t); osc2.stop(t + dur + 0.2);
}

export function playReese(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number, midi: number, vel: number, b: BassTone) {
  const f = midiToFreq(midi);
  const g = env(ctx, t, 0.02, vel * 0.5, dur, 0.7, t + dur);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.max(300, b.cutoff * 0.6);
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

export function playPad(
  ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number,
  midis: number[], vel: number, tone: PadTone, width: number,
) {
  const flavor: PadType = tone.flavor;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = tone.cutoff;
  lp.Q.value = 0.4;
  const g = ctx.createGain();
  const attack = flavor === 'keys' ? 0.01 : tone.attack;
  const level = vel * 0.3 * tone.level;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(level, t + attack);
  g.gain.setValueAtTime(level, t + Math.max(attack, dur - 0.4));
  g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.3);
  lp.connect(g).connect(dest);

  for (let i = 0; i < midis.length; i++) {
    const midi = midis[i];
    const f = midiToFreq(midi);
    const makePan = (p: number) => {
      const pan = ctx.createStereoPanner();
      pan.pan.value = p * width;
      pan.connect(lp);
      return pan;
    };
    if (flavor === 'keys') {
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
      const types: OscillatorType[] = flavor === 'airy' ? ['sawtooth', 'triangle'] : ['sawtooth', 'sawtooth'];
      const dets = [-tone.detune, tone.detune];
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
  }
}

/* ------------------------------ Лиды ------------------------------ */

export function playLead(
  ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number,
  midi: number, vel: number, flavor: LeadType, tone?: LeadTone,
) {
  const f = midiToFreq(midi);
  const bright = tone?.brightness ?? 1;
  const level = tone?.level ?? 1;
  const addVibrato = (osc: OscillatorNode) => {
    if (!tone || tone.vibrato < 0.08) return;
    const vib = ctx.createOscillator();
    vib.frequency.value = 4.8 + tone.vibrato * 2;
    const vg = ctx.createGain();
    vg.gain.value = f * 0.009 * tone.vibrato;
    vib.connect(vg).connect(osc.frequency);
    vib.start(t + 0.12); vib.stop(t + dur + 1);
  };
  switch (flavor) {
    case 'bell': {
      const mod = ctx.createOscillator();
      mod.frequency.value = f * 3.5;
      const modG = ctx.createGain();
      modG.gain.setValueAtTime(f * 2.2 * bright, t);
      modG.gain.setTargetAtTime(f * 0.1, t, 0.12);
      const car = ctx.createOscillator();
      car.type = 'sine';
      car.frequency.value = f;
      mod.connect(modG).connect(car.frequency);
      addVibrato(car);
      const g = env(ctx, t, 0.002, vel * 0.5 * level, Math.max(0.7, dur));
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
      lp.frequency.setValueAtTime(Math.min(14000, f * 9 * bright), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 1.3), t + 0.16);
      lp.Q.value = 2.5;
      addVibrato(o);
      const g = env(ctx, t, 0.002, vel * 0.4 * level, Math.max(0.35, dur * 0.7));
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
      lp.frequency.setValueAtTime(1200 * bright, t);
      lp.frequency.linearRampToValueAtTime(3800 * bright, t + Math.min(0.3, dur / 2));
      const g = env(ctx, t, 0.02, vel * 0.3 * level, dur, 0.75, t + dur);
      for (const det of [-10, 0, 10]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        if (det === 0) addVibrato(o);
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
      const g = env(ctx, t, 0.06, vel * 0.45 * level, dur, 0.8, t + dur);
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
      o3.frequency.value = Math.min(15000, f * 14.1);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.4 * bright, t);
      g2.gain.setTargetAtTime(0.03, t, 0.3);
      const g3 = ctx.createGain();
      g3.gain.setValueAtTime(0.12, t);
      g3.gain.setTargetAtTime(0.0001, t, 0.03);
      addVibrato(o1);
      const g = env(ctx, t, 0.003, vel * 0.5 * level, Math.max(0.8, dur));
      o1.connect(g);
      o2.connect(g2).connect(g);
      o3.connect(g3).connect(g);
      g.connect(dest);
      o1.start(t); o1.stop(t + dur + 1);
      o2.start(t); o2.stop(t + dur + 1);
      o3.start(t); o3.stop(t + 0.2);
      break;
    }
    case 'piano': {
      // тёмное трэп-пиано: расстроенные слои + молоточек + закрывающийся фильтр
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(9000, f * 7 * bright), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 2.2), t + 0.55);
      const g = env(ctx, t, 0.003, vel * 0.52 * level, Math.max(1.1, Math.min(2.2, dur * 0.9)));
      const layers: [number, number, number, OscillatorType][] = [
        [1, -4, 1, 'triangle'],
        [1, 4, 0.8, 'triangle'],
        [2, 0, 0.3, 'sine'],
        [3.004, 0, 0.1, 'sine'],
      ];
      for (const [mult, det, amp, type] of layers) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f * mult;
        o.detune.value = det;
        const og = ctx.createGain();
        og.gain.setValueAtTime(amp, t);
        if (mult > 1) og.gain.setTargetAtTime(amp * 0.15, t, 0.22);
        o.connect(og).connect(lp);
        o.start(t); o.stop(t + dur + 1.6);
      }
      const hammer = ctx.createBufferSource();
      hammer.buffer = getNoiseBuffer(ctx);
      const hbp = ctx.createBiquadFilter();
      hbp.type = 'bandpass';
      hbp.frequency.value = Math.min(7500, f * 6);
      hbp.Q.value = 0.9;
      const hg = env(ctx, t, 0.001, vel * 0.1, 0.018);
      hammer.connect(hbp).connect(hg).connect(dest);
      hammer.start(t, 0.7, 0.04);
      lp.connect(g).connect(dest);
      break;
    }
    case 'darksynth': {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900 * bright, t);
      lp.frequency.exponentialRampToValueAtTime(2200 * bright, t + 0.08);
      lp.frequency.exponentialRampToValueAtTime(700 * bright, t + Math.max(0.3, dur));
      lp.Q.value = 1.2;
      const g = env(ctx, t, 0.01, vel * 0.38 * level, Math.max(0.5, dur * 0.9));
      for (const [det, pan] of [[-14, -0.4], [0, 0], [14, 0.4]] as const) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        if (det === 0) addVibrato(o);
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
