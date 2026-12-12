/**
 * Офлайн-рендер движка в Node (node-web-audio-api) для контроля качества:
 *  - синтезирует несколько РАЗНЫХ «напевов» (регистр, ритм, темп);
 *  - прогоняет полный пайплайн: анализ → композиция → рендер;
 *  - сохраняет WAV в preview/ и печатает метрики различия треков.
 *
 * Запуск: npx tsx scripts/preview.ts [--quick]
 * В репозиторий WAV не попадают (preview/ в .gitignore).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { OfflineAudioContext } from 'node-web-audio-api';

Object.assign(globalThis, { OfflineAudioContext });

const { analyzeMelody } = await import('../src/lib/analysis');
const { compose } = await import('../src/engine/compose');
const { renderScore } = await import('../src/engine/render');
const { encodeWav } = await import('../src/lib/wav');
import type { StyleId } from '../src/engine/styles';

/* ---------- синтез «пения» (голосоподобный тон с вибрато и дыханием) ---------- */

function midiToFreq(m: number) { return 440 * Math.pow(2, (m - 69) / 12); }

interface SungNote { midi: number; dur: number; gap?: number }

function synthSinging(notes: SungNote[], sr = 44100): Float32Array {
  const total = notes.reduce((a, n) => a + n.dur + (n.gap ?? 0.06), 0.4);
  const out = new Float32Array(Math.ceil(total * sr));
  let t0 = 0.15;
  let phase = 0;
  for (const n of notes) {
    const f = midiToFreq(n.midi);
    const start = Math.floor(t0 * sr);
    const len = Math.floor(n.dur * sr);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.3 * t);
      phase += (2 * Math.PI * f * vib) / sr;
      // голосоподобный спектр: основная + 2-я/3-я гармоники
      const s = Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.18 * Math.sin(3 * phase);
      const env = Math.min(1, i / (0.03 * sr)) * Math.min(1, (len - i) / (0.06 * sr));
      const idx = start + i;
      if (idx < out.length) out[idx] += s * env * 0.32;
    }
    t0 += n.dur + (n.gap ?? 0.06);
  }
  return out;
}

/* ---------- метрики ---------- */

function bandEnergies(ch: Float32Array, sr: number): number[] {
  // грубые энергии полос через каскад однополюсных фильтров на даунсэмпле
  const bands = [120, 350, 900, 2500, 6000];
  const res: number[] = [];
  for (let b = 0; b <= bands.length; b++) {
    const lo = b === 0 ? 0 : bands[b - 1];
    const hi = b === bands.length ? sr / 2 : bands[b];
    let e = 0;
    // naive goertzel-ish: сэмплируем 60 частот в полосе через DFT по кускам — дорого; проще: взять спектр через FFT не хочется писать. Используем фильтр.
    let lp1 = 0, lp2 = 0;
    const a1 = 1 - Math.exp(-2 * Math.PI * hi / sr);
    const a2 = 1 - Math.exp(-2 * Math.PI * lo / sr);
    for (let i = 0; i < ch.length; i += 2) {
      lp1 += a1 * (ch[i] - lp1);
      lp2 += a2 * (ch[i] - lp2);
      const v = lp1 - lp2;
      e += v * v;
    }
    res.push(Math.sqrt(e / (ch.length / 2)));
  }
  return res;
}

function onsetDensity(ch: Float32Array, sr: number): number {
  const win = Math.floor(sr * 0.02);
  let prev = 0, count = 0;
  for (let i = 0; i + win < ch.length; i += win) {
    let e = 0;
    for (let j = 0; j < win; j++) e += ch[i + j] * ch[i + j];
    e = Math.sqrt(e / win);
    if (e > prev * 1.6 && e > 0.02) count++;
    prev = e;
  }
  return count / (ch.length / sr);
}

function dist(a: number[], b: number[]): number {
  const na = Math.hypot(...a) || 1;
  const nb = Math.hypot(...b) || 1;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] / na - b[i] / nb);
  return d;
}

/* ---------- сценарии «по-разному пою» ---------- */

const SCENARIOS: { name: string; style: StyleId; seed: number; notes: SungNote[] }[] = [
  {
    name: 'low-slow', style: 'ru-trap', seed: 101,
    // низкий медленный бубнёж
    notes: [
      { midi: 50, dur: 0.7, gap: 0.25 }, { midi: 53, dur: 0.6, gap: 0.2 },
      { midi: 50, dur: 0.7, gap: 0.3 }, { midi: 48, dur: 0.9, gap: 0.5 },
      { midi: 50, dur: 0.7, gap: 0.25 }, { midi: 55, dur: 0.6, gap: 0.2 },
      { midi: 53, dur: 1.1, gap: 0.6 },
    ],
  },
  {
    name: 'high-fast', style: 'ru-trap', seed: 101, // тот же seed и стиль — отличаться должно само пение!
    // высокая быстрая фраза
    notes: [
      { midi: 72, dur: 0.22, gap: 0.08 }, { midi: 74, dur: 0.22, gap: 0.08 },
      { midi: 76, dur: 0.3, gap: 0.12 }, { midi: 72, dur: 0.22, gap: 0.08 },
      { midi: 79, dur: 0.45, gap: 0.3 }, { midi: 76, dur: 0.22, gap: 0.08 },
      { midi: 74, dur: 0.22, gap: 0.08 }, { midi: 72, dur: 0.5, gap: 0.4 },
      { midi: 71, dur: 0.22, gap: 0.08 }, { midi: 72, dur: 0.6, gap: 0.3 },
    ],
  },
  {
    name: 'same-sing-seed2', style: 'ru-trap', seed: 202,
    // та же мелодия, что low-slow, другой seed — «Другой вариант»
    notes: [
      { midi: 50, dur: 0.7, gap: 0.25 }, { midi: 53, dur: 0.6, gap: 0.2 },
      { midi: 50, dur: 0.7, gap: 0.3 }, { midi: 48, dur: 0.9, gap: 0.5 },
      { midi: 50, dur: 0.7, gap: 0.25 }, { midi: 55, dur: 0.6, gap: 0.2 },
      { midi: 53, dur: 1.1, gap: 0.6 },
    ],
  },
  {
    name: 'trap-style', style: 'trap', seed: 303,
    notes: [
      { midi: 62, dur: 0.3, gap: 0.1 }, { midi: 65, dur: 0.3, gap: 0.1 },
      { midi: 67, dur: 0.5, gap: 0.35 }, { midi: 65, dur: 0.3, gap: 0.1 },
      { midi: 62, dur: 0.8, gap: 0.5 }, { midi: 60, dur: 0.4, gap: 0.15 },
      { midi: 62, dur: 0.9, gap: 0.4 },
    ],
  },
];

const quick = process.argv.includes('--quick');
mkdirSync('preview', { recursive: true });

const results: { name: string; bands: number[]; onsets: number; info: string }[] = [];

for (const sc of SCENARIOS.slice(0, quick ? 2 : SCENARIOS.length)) {
  const signal = synthSinging(sc.notes);
  const analysis = analyzeMelody(signal, 44100);
  const score = compose(analysis, { style: sc.style, references: [], mood: 'auto', seed: sc.seed });
  const t0 = Date.now();
  const buf = await renderScore(score);
  const ch0 = buf.getChannelData(0);
  const bands = bandEnergies(ch0, buf.sampleRate);
  const onsets = onsetDensity(ch0, buf.sampleRate);
  const peak = ch0.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const rms = Math.sqrt(ch0.reduce((a, v) => a + v * v, 0) / ch0.length);
  const info = [
    `bpm=${score.bpm}`, `key=${score.key.tonic}${score.key.mode}`, `style=${score.styleUsed}`,
    `hatGrid=${score.hatGrid}`, `lead=${score.palette.lead.flavor}`, `pad=${score.palette.pad.flavor}`,
    `kick f1=${score.palette.kick.f1.toFixed(0)}Hz`, `notes=${analysis.notes.length}`,
    `loopBars=${score.loopBars}`, `dur=${score.durationSec.toFixed(0)}s`,
    `render=${((Date.now() - t0) / 1000).toFixed(1)}s`, `peak=${peak.toFixed(2)}`, `rms=${rms.toFixed(3)}`,
  ].join(' ');
  console.log(`[${sc.name}] ${info}`);
  const wav = encodeWav({
    sampleRate: buf.sampleRate,
    channels: [buf.getChannelData(0), buf.getChannelData(1)],
  }, 16);
  writeFileSync(`preview/${sc.name}.wav`, Buffer.from(wav));
  results.push({ name: sc.name, bands, onsets, info });
}

console.log('\n--- матрица различий (band-energy L1; >0.25 = заметно разные) ---');
for (let i = 0; i < results.length; i++) {
  for (let j = i + 1; j < results.length; j++) {
    const d = dist(results[i].bands, results[j].bands);
    const od = Math.abs(results[i].onsets - results[j].onsets);
    console.log(`${results[i].name} vs ${results[j].name}: spectral=${d.toFixed(3)} onsetΔ=${od.toFixed(2)}/s`);
  }
}
