/**
 * Опциональная AI-генерация: MusicGen (meta/musicgen, model_version: stereo-melody-large)
 * через Replicate API — модель с настоящим audio-conditioning (melody conditioning).
 *
 * Честные ограничения:
 *  - нужен платный Replicate API-токен (≈$0.05 за генерацию);
 *  - браузер не может обращаться к Replicate напрямую (CORS + утечка токена),
 *    поэтому запросы идут через локальный прокси-сервер (папка server/);
 *  - максимум 30 секунд аудио за один запрос;
 *  - запись пользователя отправляется на внешний сервис (Replicate) — только
 *    после явного согласия в интерфейсе.
 *
 * По умолчанию приложение использует встроенный офлайн-движок (анализ + композиция
 * + синтез). AI-режим — дополнительная опция.
 */
import type { GenOptions } from './compose';
import type { MelodyAnalysis } from '../lib/analysis';
import { keyName } from '../lib/theory';
import { REFERENCES, STYLES } from './styles';

export interface AiConfig {
  enabled: boolean;
  serverUrl: string; // напр. http://localhost:8787
  consent: boolean; // согласие на отправку записи во внешний сервис
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  enabled: false,
  serverUrl: 'http://localhost:8787',
  consent: false,
};

/** Текстовый промпт по настройкам — описывает звучание, не копируя исполнителей. */
export function buildPrompt(analysis: MelodyAnalysis, opts: GenOptions, bpm: number): string {
  const style = STYLES.find((s) => s.id === opts.style);
  const parts: string[] = [];
  const styleText: Record<string, string> = {
    'ru-trap': 'modern russian trap beat, atmospheric dark synths, deep 808 bass, crisp hi-hats',
    trap: 'hard trap beat, booming 808 bass with glides, rapid hi-hat rolls, dark atmosphere',
    hiphop: 'boom bap hip-hop beat, dusty drums, warm keys, head-nodding groove',
    pop: 'modern pop instrumental, bright synths, punchy drums, catchy arrangement',
    electronic: 'energetic electronic dance track, driving four-on-the-floor kick, wide synths',
    rnb: 'smooth contemporary r&b instrumental, soft keys, laid-back drums, warm bass',
    lofi: 'lo-fi hip-hop beat, vinyl crackle, mellow dusty keys, relaxed drums',
  };
  parts.push(styleText[style?.id ?? 'ru-trap'] ?? styleText['ru-trap']);
  for (const refId of opts.references) {
    const ref = REFERENCES.find((r) => r.id === refId);
    if (ref) parts.push(ref.hint.toLowerCase());
  }
  const moodText: Record<string, string> = {
    calm: 'calm and mellow mood',
    dark: 'dark moody atmosphere',
    energetic: 'energetic and uplifting',
    aggressive: 'aggressive hard-hitting energy',
  };
  if (opts.mood !== 'auto' && moodText[opts.mood]) parts.push(moodText[opts.mood]);
  parts.push(`${bpm} bpm`, `${keyName(analysis.key)} key`, 'instrumental, no vocals, high quality mix');
  return parts.join(', ');
}

export interface AiGenerateResult {
  audio: Blob;
}

export async function generateWithMusicGen(
  recordingWav: Blob,
  prompt: string,
  durationSec: number,
  serverUrl: string,
  signal?: AbortSignal,
): Promise<AiGenerateResult> {
  const form = new FormData();
  form.set('audio', recordingWav, 'melody.wav');
  form.set('prompt', prompt);
  form.set('duration', String(Math.min(30, Math.max(8, Math.round(durationSec)))));

  const res = await fetch(`${serverUrl.replace(/\/$/, '')}/api/generate`, {
    method: 'POST',
    body: form,
    signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`AI-сервер ответил ${res.status}: ${text.slice(0, 300)}`);
  }
  const audio = await res.blob();
  if (audio.size < 1000) throw new Error('AI-сервер вернул пустой результат');
  return { audio };
}

export async function checkAiServer(serverUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${serverUrl.replace(/\/$/, '')}/api/health`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; hasToken?: boolean };
    return !!data.ok && !!data.hasToken;
  } catch {
    return false;
  }
}
