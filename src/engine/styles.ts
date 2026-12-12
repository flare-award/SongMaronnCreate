/**
 * Музыкальные стили и референсы.
 *
 * Референсы (Madk1d, Kai Angel, VILIAN, Toxi$, Big Baby Tape, OG Buda, Aarne,
 * dabbackwood) описаны НЕ как копии чужих треков, а как наборы продюсерских
 * характеристик: диапазон темпа, плотность хэтов, характер 808, тип пэдов и
 * лид-инструмента, атмосфера. Композиция всегда строится из мелодии пользователя.
 */

export type StyleId =
  | 'auto'
  | 'ru-trap'
  | 'trap'
  | 'hiphop'
  | 'pop'
  | 'electronic'
  | 'rnb'
  | 'lofi';

export type MoodId = 'auto' | 'calm' | 'dark' | 'energetic' | 'aggressive';

export type ReferenceId =
  | 'madk1d'
  | 'kai-angel'
  | 'vilian'
  | 'toxis'
  | 'bbt'
  | 'og-buda'
  | 'aarne'
  | 'dabbackwood';

export type PadType = 'dark' | 'warm' | 'airy' | 'keys' | 'choir' | 'none';
export type LeadType = 'bell' | 'pluck' | 'saw' | 'flute' | 'keys' | 'darksynth' | 'piano';
export type BassType = 'sub808' | 'round' | 'reese';

export interface StyleParams {
  bpmRange: [number, number];
  /** снейр на 3-ю долю (half-time, трэп) или на 2 и 4 */
  halfTime: boolean;
  swing: number; // 0..0.3 — смещение чётных 16-х
  hatDensity: number; // 0..1
  rollChance: number; // вероятность хэт-ролла
  openHatChance: number;
  percDensity: number; // 0..1
  bassType: BassType;
  bassBusy: number; // 0..1 — подвижность 808
  glideChance: number;
  padType: PadType;
  leadType: LeadType;
  leadOctave: number; // сдвиг лида от спетой мелодии (в октавах)
  counterMelody: boolean; // арп/контрапункт во второй секции
  darkness: number; // 0..1 —влияет на фильтры/выбор аккордов
  energy: number; // 0..1
  crackle: boolean; // винил (lo-fi)
  stereoWidth: number; // 0..1
  kickDensity: number; // 0..1
}

export interface StyleDef {
  id: StyleId;
  label: string;
  hint: string;
  params: StyleParams;
}

export const STYLES: StyleDef[] = [
  {
    id: 'auto',
    label: 'Авто',
    hint: 'Подбор по вашей мелодии',
    params: null as unknown as StyleParams, // резолвится из анализа
  },
  {
    id: 'ru-trap',
    label: 'Русский рэп',
    hint: 'Современный русскоязычный трэп',
    params: {
      bpmRange: [130, 165], halfTime: true, swing: 0.04, hatDensity: 0.72,
      rollChance: 0.3, openHatChance: 0.18, percDensity: 0.35,
      bassType: 'sub808', bassBusy: 0.55, glideChance: 0.35,
      padType: 'dark', leadType: 'piano', leadOctave: 1, counterMelody: true,
      darkness: 0.7, energy: 0.65, crackle: false, stereoWidth: 0.7, kickDensity: 0.5,
    },
  },
  {
    id: 'trap',
    label: 'Trap',
    hint: 'Классический трэп, жирный 808',
    params: {
      bpmRange: [130, 170], halfTime: true, swing: 0.02, hatDensity: 0.8,
      rollChance: 0.45, openHatChance: 0.22, percDensity: 0.3,
      bassType: 'sub808', bassBusy: 0.7, glideChance: 0.5,
      padType: 'dark', leadType: 'pluck', leadOctave: 1, counterMelody: false,
      darkness: 0.75, energy: 0.75, crackle: false, stereoWidth: 0.65, kickDensity: 0.6,
    },
  },
  {
    id: 'hiphop',
    label: 'Hip-Hop',
    hint: 'Грувовый бум-бэп характер',
    params: {
      bpmRange: [82, 100], halfTime: false, swing: 0.16, hatDensity: 0.5,
      rollChance: 0.08, openHatChance: 0.12, percDensity: 0.25,
      bassType: 'round', bassBusy: 0.45, glideChance: 0.1,
      padType: 'keys', leadType: 'keys', leadOctave: 0, counterMelody: true,
      darkness: 0.45, energy: 0.55, crackle: true, stereoWidth: 0.5, kickDensity: 0.55,
    },
  },
  {
    id: 'pop',
    label: 'Pop',
    hint: 'Светлое современное звучание',
    params: {
      bpmRange: [100, 128], halfTime: false, swing: 0.02, hatDensity: 0.55,
      rollChance: 0.1, openHatChance: 0.25, percDensity: 0.4,
      bassType: 'round', bassBusy: 0.5, glideChance: 0.05,
      padType: 'airy', leadType: 'pluck', leadOctave: 1, counterMelody: true,
      darkness: 0.25, energy: 0.6, crackle: false, stereoWidth: 0.8, kickDensity: 0.7,
    },
  },
  {
    id: 'electronic',
    label: 'Electronic',
    hint: 'Клубная электроника',
    params: {
      bpmRange: [118, 132], halfTime: false, swing: 0, hatDensity: 0.65,
      rollChance: 0.12, openHatChance: 0.5, percDensity: 0.45,
      bassType: 'reese', bassBusy: 0.65, glideChance: 0.15,
      padType: 'airy', leadType: 'saw', leadOctave: 1, counterMelody: true,
      darkness: 0.4, energy: 0.85, crackle: false, stereoWidth: 0.9, kickDensity: 0.95,
    },
  },
  {
    id: 'rnb',
    label: 'R&B',
    hint: 'Мягкий современный R&B',
    params: {
      bpmRange: [86, 112], halfTime: true, swing: 0.12, hatDensity: 0.45,
      rollChance: 0.15, openHatChance: 0.1, percDensity: 0.3,
      bassType: 'round', bassBusy: 0.4, glideChance: 0.25,
      padType: 'warm', leadType: 'keys', leadOctave: 0, counterMelody: true,
      darkness: 0.35, energy: 0.4, crackle: false, stereoWidth: 0.75, kickDensity: 0.4,
    },
  },
  {
    id: 'lofi',
    label: 'Lo-Fi',
    hint: 'Тёплый пыльный лоу-фай',
    params: {
      bpmRange: [70, 90], halfTime: false, swing: 0.2, hatDensity: 0.4,
      rollChance: 0.03, openHatChance: 0.08, percDensity: 0.2,
      bassType: 'round', bassBusy: 0.3, glideChance: 0.05,
      padType: 'keys', leadType: 'keys', leadOctave: 0, counterMelody: false,
      darkness: 0.4, energy: 0.3, crackle: true, stereoWidth: 0.45, kickDensity: 0.45,
    },
  },
];

export interface ReferenceDef {
  id: ReferenceId;
  label: string;
  hint: string;
  /** частичная модификация параметров стиля */
  mod: Partial<StyleParams>;
}

export const REFERENCES: ReferenceDef[] = [
  {
    id: 'madk1d',
    label: 'Madk1d',
    hint: 'Альтернативный тёмный поп-трэп',
    mod: { darkness: 0.8, padType: 'dark', leadType: 'darksynth', hatDensity: 0.6, energy: 0.6, stereoWidth: 0.85 },
  },
  {
    id: 'kai-angel',
    label: 'Kai Angel',
    hint: 'Мрачная атмосфера, тяжёлый 808',
    mod: { darkness: 0.95, padType: 'choir', bassBusy: 0.65, glideChance: 0.5, energy: 0.8, leadType: 'darksynth', bpmRange: [135, 170] },
  },
  {
    id: 'vilian',
    label: 'VILIAN',
    hint: 'Агрессивный дрейнерский саунд',
    mod: { darkness: 0.9, energy: 0.9, hatDensity: 0.85, rollChance: 0.5, bassBusy: 0.8, leadType: 'saw', kickDensity: 0.65 },
  },
  {
    id: 'toxis',
    label: 'Toxi$',
    hint: 'Новая волна, бодрый флоу',
    mod: { energy: 0.8, swing: 0.06, hatDensity: 0.75, percDensity: 0.5, leadType: 'pluck', darkness: 0.55 },
  },
  {
    id: 'bbt',
    label: 'Big Baby Tape',
    hint: 'Бодрый классический трэп-бэнгер',
    mod: { rollChance: 0.55, openHatChance: 0.3, bassBusy: 0.75, glideChance: 0.6, energy: 0.85, leadType: 'pluck', darkness: 0.6 },
  },
  {
    id: 'og-buda',
    label: 'OG Buda',
    hint: 'Расслабленный мелодичный флекс',
    mod: { energy: 0.5, swing: 0.1, hatDensity: 0.55, padType: 'warm', leadType: 'piano', darkness: 0.5, bassBusy: 0.45 },
  },
  {
    id: 'aarne',
    label: 'Aarne',
    hint: 'Мелодичные колокольчики, воздух',
    mod: { leadType: 'bell', padType: 'airy', counterMelody: true, stereoWidth: 0.9, darkness: 0.55, energy: 0.7 },
  },
  {
    id: 'dabbackwood',
    label: 'dabbackwood',
    hint: 'Сырой грязный андеграунд',
    mod: { darkness: 0.85, crackle: true, hatDensity: 0.65, percDensity: 0.2, bassType: 'sub808', energy: 0.7, leadType: 'pluck' },
  },
];

export const MOODS: { id: MoodId; label: string }[] = [
  { id: 'auto', label: 'Авто' },
  { id: 'calm', label: 'Спокойное' },
  { id: 'dark', label: 'Тёмное' },
  { id: 'energetic', label: 'Энергичное' },
  { id: 'aggressive', label: 'Агрессивное' },
];

export function applyMood(p: StyleParams, mood: MoodId): StyleParams {
  const out = { ...p };
  switch (mood) {
    case 'calm':
      out.energy = Math.max(0.15, p.energy - 0.3);
      out.hatDensity = Math.max(0.2, p.hatDensity - 0.25);
      out.rollChance *= 0.4;
      out.kickDensity = Math.max(0.25, p.kickDensity - 0.2);
      out.darkness = Math.max(0, p.darkness - 0.15);
      break;
    case 'dark':
      out.darkness = Math.min(1, p.darkness + 0.3);
      out.padType = p.padType === 'none' ? 'dark' : p.padType === 'airy' ? 'dark' : p.padType;
      break;
    case 'energetic':
      out.energy = Math.min(1, p.energy + 0.25);
      out.hatDensity = Math.min(1, p.hatDensity + 0.15);
      out.kickDensity = Math.min(1, p.kickDensity + 0.15);
      break;
    case 'aggressive':
      out.energy = Math.min(1, p.energy + 0.35);
      out.darkness = Math.min(1, p.darkness + 0.2);
      out.rollChance = Math.min(0.7, p.rollChance + 0.2);
      out.bassBusy = Math.min(1, p.bassBusy + 0.2);
      break;
  }
  return out;
}

/** Смешивает параметры стиля с выбранными референсами (усреднение модификаций). */
export function applyReferences(p: StyleParams, refs: ReferenceId[]): StyleParams {
  if (refs.length === 0) return p;
  const out: StyleParams = { ...p };
  const numeric: (keyof StyleParams)[] = [
    'swing', 'hatDensity', 'rollChance', 'openHatChance', 'percDensity', 'bassBusy',
    'glideChance', 'darkness', 'energy', 'stereoWidth', 'kickDensity', 'leadOctave',
  ];
  const acc = new Map<keyof StyleParams, number[]>();
  for (const id of refs) {
    const ref = REFERENCES.find((r) => r.id === id);
    if (!ref) continue;
    for (const [k, v] of Object.entries(ref.mod) as [keyof StyleParams, unknown][]) {
      if (numeric.includes(k) && typeof v === 'number') {
        const arr = acc.get(k) ?? [];
        arr.push(v);
        acc.set(k, arr);
      } else {
        // нечисловые (типы инструментов) — последний референс побеждает
        (out as unknown as Record<string, unknown>)[k as string] = v;
      }
    }
  }
  for (const [k, vals] of acc) {
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    // усредняем с базовым значением 30/70 в пользу референса
    const base = out[k] as number;
    (out as unknown as Record<string, unknown>)[k as string] = base * 0.3 + avg * 0.7;
  }
  return out;
}

/** Автовыбор стиля по анализу мелодии. */
export function autoStyle(opts: { minor: boolean; density: number; bpm: number }): StyleId {
  const { minor, density, bpm } = opts;
  if (!minor && bpm >= 100 && bpm <= 130) return 'pop';
  if (minor && density < 1.2 && bpm < 100) return 'rnb';
  if (minor) return 'ru-trap';
  return bpm > 115 ? 'pop' : 'hiphop';
}

export function resolveStyleParams(id: StyleId): StyleParams {
  const def = STYLES.find((s) => s.id === id && s.id !== 'auto') ?? STYLES[1];
  return { ...def.params };
}
