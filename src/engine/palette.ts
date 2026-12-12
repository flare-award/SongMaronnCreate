/**
 * Звуковая палитра генерации: тембры всех инструментов рандомизируются
 * для каждого трека из seed + параметров стиля/референсов + характера пения
 * (регистр, плотность, энергия). Два трека не звучат одинаково: у каждого
 * свой кик, свой 808, свои хэты, свой характер пэдов и лида.
 */
import type { Rng } from '../lib/random';
import { pick, pickWeighted, rand, chance } from '../lib/random';
import type { StyleParams, PadType, LeadType } from './styles';

export interface MelodyProfile {
  /** медианная midi-нота пения */
  medianMidi: number;
  /** нот в секунду */
  density: number;
  /** доля вокализованного времени 0..1 */
  voicedRatio: number;
}

export interface KickTone {
  f0: number; // стартовая частота клика-питча
  f1: number; // конечная частота тела
  decay: number;
  click: number; // 0..1
  sat: number; // 0..1
}

export interface SnareTone {
  bpFreq: number;
  q: number;
  tone: number; // частота тонального слоя
  decay: number;
  toneMix: number;
}

export interface ClapTone {
  freq: number;
  spreadMs: number;
  bursts: number;
  decay: number;
}

export interface HatTone {
  hpf: number;
  decay: number;
  openDecay: number;
  metallic: number; // 0 = шум, 1 = металлические парциалы (808-стиль)
  ringRatio: number; // соотношение парциалов — "характер" металла
}

export interface BassTone {
  sat: number;
  cutoff: number;
  punch: number; // глубина питч-энвелопа
  subBlend: number; // доля чистого синуса
  harmonic: number; // примесь 2-й гармоники 0..0.5
  release: number;
}

export interface PadTone {
  flavor: PadType;
  cutoff: number;
  detune: number; // в центах
  attack: number;
  voicingCenter: number; // midi-центр раскладки аккорда
  level: number;
}

export interface LeadTone {
  flavor: LeadType;
  vibrato: number; // 0..1
  brightness: number; // множитель к фильтрам
  echo: boolean; // лёгкое дотed-эхо лида
  level: number;
}

export interface Palette {
  kick: KickTone;
  snare: SnareTone;
  clap: ClapTone;
  hat: HatTone;
  bass: BassTone;
  pad: PadTone;
  lead: LeadTone;
  counterFlavor: LeadType;
  reverb: { size: number; amount: number };
  airDb: number; // мастер-шельф
  hatSeed: number; // seed металлического буфера хэта
}

/** Пулы лид-тембров по стилям: основной тип стиля — лишь приоритет, не константа. */
const LEAD_POOLS: Record<string, [LeadType, number][]> = {
  piano: [['piano', 5], ['bell', 2.5], ['pluck', 2], ['darksynth', 1.2], ['keys', 1]],
  bell: [['bell', 5], ['piano', 2.5], ['pluck', 2], ['keys', 1.5], ['darksynth', 1.5], ['flute', 0.7]],
  pluck: [['pluck', 5], ['piano', 2], ['bell', 2], ['saw', 1.5], ['darksynth', 1.5]],
  saw: [['saw', 5], ['darksynth', 2.5], ['pluck', 1.5], ['bell', 1]],
  keys: [['keys', 5], ['piano', 3], ['bell', 2], ['pluck', 1.5], ['flute', 1]],
  flute: [['flute', 5], ['keys', 2], ['bell', 2], ['piano', 1.5]],
  darksynth: [['darksynth', 5], ['piano', 2], ['bell', 2], ['saw', 2], ['pluck', 1]],
};

const PAD_POOLS: Record<string, [PadType, number][]> = {
  dark: [['dark', 5], ['choir', 2], ['warm', 1.5], ['keys', 1]],
  warm: [['warm', 5], ['keys', 2], ['dark', 1.5]],
  airy: [['airy', 5], ['warm', 2], ['keys', 1.5], ['choir', 1]],
  keys: [['keys', 5], ['warm', 2.5], ['airy', 1]],
  choir: [['choir', 5], ['dark', 2.5], ['warm', 1]],
  none: [['dark', 1]],
};

export function buildPalette(rng: Rng, p: StyleParams, profile: MelodyProfile): Palette {
  const dark = p.darkness;
  const energy = p.energy;
  // регистр пения двигает яркость: низкий бубнёж → темнее, свист → ярче
  const registerBright = Math.max(-1, Math.min(1, (profile.medianMidi - 64) / 18));

  const kick: KickTone = {
    f0: rand(rng, 120, 210) * (1 + energy * 0.25),
    f1: rand(rng, 32, 52),
    decay: rand(rng, 0.3, 0.65) * (energy > 0.7 ? 0.85 : 1),
    click: rand(rng, 0.15, 0.55) + energy * 0.2,
    sat: rand(rng, 0.2, 0.7),
  };

  const snare: SnareTone = {
    bpFreq: rand(rng, 1500, 3400) * (1 + registerBright * 0.15),
    q: rand(rng, 0.5, 1.4),
    tone: rand(rng, 150, 240),
    decay: rand(rng, 0.13, 0.3),
    toneMix: rand(rng, 0.25, 0.7),
  };

  const clap: ClapTone = {
    freq: rand(rng, 1000, 1900),
    spreadMs: rand(rng, 8, 16),
    bursts: pick(rng, [3, 3, 4]),
    decay: rand(rng, 0.2, 0.38),
  };

  const hat: HatTone = {
    hpf: rand(rng, 6500, 9500) + registerBright * 800,
    decay: rand(rng, 0.03, 0.07),
    openDecay: rand(rng, 0.22, 0.45),
    metallic: chance(rng, 0.55) ? rand(rng, 0.4, 0.9) : rand(rng, 0, 0.25),
    ringRatio: rand(rng, 1.3, 2.1),
  };

  const bass: BassTone = {
    sat: rand(rng, 0.35, 0.95) * (0.6 + energy * 0.5),
    cutoff: rand(rng, 500, 1400) * (1 - dark * 0.3),
    punch: rand(rng, 0.8, 2.6),
    subBlend: rand(rng, 0.5, 0.9),
    harmonic: rand(rng, 0, 0.4),
    release: rand(rng, 0.05, 0.14),
  };

  const padFlavor = pickWeighted(rng, PAD_POOLS[p.padType] ?? PAD_POOLS.dark);
  const pad: PadTone = {
    flavor: padFlavor,
    cutoff: rand(rng, 700, 2800) * (1 - dark * 0.45) * (1 + registerBright * 0.2) + 400,
    detune: rand(rng, 5, 16),
    attack: rand(rng, 0.15, 0.6),
    voicingCenter: Math.round(58 + registerBright * 5 + rand(rng, -2, 2)),
    level: rand(rng, 0.85, 1.1),
  };

  const leadFlavor = pickWeighted(rng, LEAD_POOLS[p.leadType] ?? LEAD_POOLS.bell);
  const lead: LeadTone = {
    flavor: leadFlavor,
    vibrato: rand(rng, 0, 0.6),
    brightness: (0.8 + rand(rng, 0, 0.5)) * (1 - dark * 0.25) * (1 + registerBright * 0.15),
    echo: chance(rng, 0.45),
    level: rand(rng, 0.9, 1.1),
  };

  // контр-тембр всегда отличается от лида
  const counterPool = (LEAD_POOLS[p.leadType] ?? LEAD_POOLS.bell).filter(([f]) => f !== leadFlavor);
  const counterFlavor = counterPool.length ? pickWeighted(rng, counterPool) : 'keys';

  return {
    kick, snare, clap, hat, bass, pad, lead, counterFlavor,
    reverb: {
      size: rand(rng, 1.4, 3.2) * (0.8 + dark * 0.4),
      amount: rand(rng, 0.7, 1.15),
    },
    airDb: rand(rng, 0, 3) * (1 - dark * 0.5) + registerBright,
    hatSeed: Math.floor(rng() * 0xffffffff),
  };
}
