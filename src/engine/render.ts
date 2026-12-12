/**
 * Рендер партитуры в аудиобуфер через OfflineAudioContext.
 * Групповые шины (drums / bass / harmony / lead / fx) → мастер-цепочка
 * (сайдчейн-дакинг, шина-компрессор, лимитер). Поддерживает рендер стемов.
 */
import type { Score, ScoreEvent, TrackGroup } from './compose';
import {
  makeHatBuffer, play808, playClap, playCrackle, playHat, playImpact, playKick, playLead,
  playPad, playReese, playRim, playRiser, playRoundBass, playShaker, playSnare, playSubDrop,
} from './instruments';
import { buildPalette, type Palette } from './palette';
import { mulberry32 } from '../lib/random';

export const RENDER_SAMPLE_RATE = 44100;

const GROUP_GAINS: Record<TrackGroup, number> = {
  drums: 0.9,
  bass: 0.85,
  harmony: 0.5,
  lead: 0.62,
  fx: 0.5,
};

export interface RenderOptions {
  /** какие группы рендерить; undefined = все */
  groups?: TrackGroup[];
  onProgress?: (p: number) => void;
}

function makeReverbIR(ctx: BaseAudioContext, seconds: number, decay: number, seedIn = 22222): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = seedIn >>> 0 || 22222;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const r = seed / 2147483648 - 1;
      d[i] = r * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

export async function renderScore(score: Score, opts: RenderOptions = {}): Promise<AudioBuffer> {
  const sr = RENDER_SAMPLE_RATE;
  const length = Math.ceil(score.durationSec * sr);
  const ctx = new OfflineAudioContext(2, length, sr);
  const include = new Set<TrackGroup>(opts.groups ?? ['drums', 'bass', 'harmony', 'lead', 'fx']);

  // палитра тембров; для проектов, сохранённых старой версией, строим из seed
  const pal: Palette = score.palette ?? buildPalette(mulberry32((score.seed ?? 1) >>> 0), score.params, {
    medianMidi: 64, density: 2, voicedRatio: 0.6,
  });
  const hatBuffer = makeHatBuffer(ctx, pal.hat, pal.hatSeed);

  /* -------- мастер-цепочка -------- */
  const master = ctx.createGain();
  master.gain.value = 0.92;
  const busComp = ctx.createDynamicsCompressor();
  busComp.threshold.value = -14;
  busComp.knee.value = 8;
  busComp.ratio.value = 3;
  busComp.attack.value = 0.01;
  busComp.release.value = 0.18;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2.5;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;
  const highshelf = ctx.createBiquadFilter();
  highshelf.type = 'highshelf';
  highshelf.frequency.value = 9000;
  highshelf.gain.value = pal.airDb;
  master.connect(highshelf).connect(busComp).connect(limiter).connect(ctx.destination);

  /* -------- групповые шины -------- */
  const groups = {} as Record<TrackGroup, GainNode>;
  for (const g of ['drums', 'bass', 'harmony', 'lead', 'fx'] as TrackGroup[]) {
    const node = ctx.createGain();
    node.gain.value = GROUP_GAINS[g];
    node.connect(master);
    groups[g] = node;
  }

  /* -------- реверб-сенды -------- */
  const verb = ctx.createConvolver();
  verb.buffer = makeReverbIR(ctx, pal.reverb.size, 3.2, pal.hatSeed);
  const verbGain = ctx.createGain();
  verbGain.gain.value = pal.reverb.amount;
  verb.connect(verbGain).connect(master);

  const leadSend = ctx.createGain();
  leadSend.gain.value = 0.22 + score.params.stereoWidth * 0.1;
  groups.lead.connect(leadSend).connect(verb);
  const harmSend = ctx.createGain();
  harmSend.gain.value = 0.18;
  groups.harmony.connect(harmSend).connect(verb);
  const snareSend = ctx.createGain();
  snareSend.gain.value = 0.08;
  groups.drums.connect(snareSend).connect(verb);

  /* -------- сайдчейн-дакинг от киков -------- */
  if (score.params.bassType === 'sub808' || score.params.energy > 0.5) {
    const duckTargets = [groups.harmony, groups.fx];
    const duckDepth = 0.45;
    const sortedKicks = [...new Set(score.kickSteps)].sort((a, b) => a - b);
    for (const target of duckTargets) {
      const base = target.gain.value;
      for (const ks of sortedKicks) {
        const t = ks * score.stepSec;
        if (t <= 0.02) continue;
        target.gain.setValueAtTime(base, Math.max(0, t - 0.012));
        target.gain.linearRampToValueAtTime(base * (1 - duckDepth), t + 0.012);
        target.gain.linearRampToValueAtTime(base, t + 0.22);
      }
    }
  }

  /* -------- события -------- */
  const stepSec = score.stepSec;
  // для глайдов 808: следующая нота баса
  const bassEvents = score.events
    .filter((e) => e.group === 'bass')
    .sort((a, b) => a.step - b.step);
  const nextBassMidi = new Map<ScoreEvent, number | undefined>();
  for (let i = 0; i < bassEvents.length; i++) {
    nextBassMidi.set(bassEvents[i], bassEvents[i + 1]?.midi);
  }

  const events = [...score.events].sort((a, b) => a.step - b.step);
  let processed = 0;
  for (const e of events) {
    processed++;
    if (opts.onProgress && processed % 50 === 0) opts.onProgress((processed / events.length) * 0.4);
    if (!include.has(e.group)) continue;
    const t = e.step * stepSec;
    const dur = e.steps * stepSec;
    const dest = groups[e.group];
    const vel = e.velocity;
    switch (e.instrument) {
      case 'kick': playKick(ctx, dest, t, vel, pal.kick); break;
      case 'snare': playSnare(ctx, dest, t, vel, pal.snare); break;
      case 'clap': playClap(ctx, dest, t, vel, pal.clap); break;
      case 'hat': playHat(ctx, dest, t, vel, pal.hat, hatBuffer, false); break;
      case 'openhat': playHat(ctx, dest, t, vel, pal.hat, hatBuffer, true); break;
      case 'rim': playRim(ctx, dest, t, vel); break;
      case 'shaker': playShaker(ctx, dest, t, vel); break;
      case 'bass808':
        play808(ctx, dest, t, dur, e.midi!, vel, pal.bass, e.glide ? nextBassMidi.get(e) : undefined);
        break;
      case 'bassround': playRoundBass(ctx, dest, t, dur, e.midi!, vel, pal.bass); break;
      case 'bassreese': playReese(ctx, dest, t, dur, e.midi!, vel, pal.bass); break;
      case 'pad':
        playPad(ctx, dest, t, dur, e.chordMidis!, vel, pal.pad, score.params.stereoWidth);
        break;
      case 'pluckchord': playLead(ctx, dest, t, dur, e.midi!, vel, pal.counterFlavor); break;
      case 'lead': playLead(ctx, dest, t, dur, e.midi!, vel, pal.lead.flavor, pal.lead); break;
      case 'counter': playLead(ctx, dest, t, dur, e.midi!, vel, pal.counterFlavor); break;
      case 'riser': if (t >= 0) playRiser(ctx, dest, t, dur, vel); break;
      case 'impact': playImpact(ctx, dest, t, vel); break;
      case 'subdrop': playSubDrop(ctx, dest, t, vel); break;
      case 'crackle': playCrackle(ctx, dest, t, Math.min(dur, score.durationSec), vel); break;
    }
  }

  opts.onProgress?.(0.45);
  const rendered = await ctx.startRendering();
  opts.onProgress?.(1);
  return rendered;
}
