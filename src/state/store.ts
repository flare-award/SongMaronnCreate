/**
 * Центральное состояние приложения (zustand): полный сценарий
 * запись → анализ → генерация → студия → вокал → обработка → экспорт → сохранение.
 */
import { create } from 'zustand';
import type { MelodyAnalysis } from '../lib/analysis';
import { keyName } from '../lib/theory';
import { compose, type GenOptions, type Score, type TrackGroup } from '../engine/compose';
import { renderScore } from '../engine/render';
import { buildPrompt, checkAiServer, generateWithMusicGen, DEFAULT_AI_CONFIG, type AiConfig } from '../engine/ai';
import { analyzeInWorker, preprocessVocalInWorker } from '../audio/workers';
import { decodeBlob, getAudioContext, toMonoResampled } from '../audio/context';
import { MicRecorder, listMicrophones, type MicInfo } from '../audio/recorder';
import { transport, DEFAULT_CLIP, DEFAULT_MIX, type MixSettings, type VocalClip } from '../audio/player';
import { VOCAL_PRESETS, DEFAULT_VOCAL_FX, type VocalFxSettings } from '../audio/vocalChain';
import {
  encodeBuffer, downloadBlob, renderMixdown, renderVarispeed,
  VERSION_RATES, type AudioFormat, type ExportTarget, type VersionId,
} from '../audio/export';
import { encodeWav, audioBufferToWavInput } from '../lib/wav';
import {
  deleteProject as dbDeleteProject, loadBlob, loadProject, loadProjects,
  newProjectId, saveBlob, saveProjectMeta, type ProjectMeta,
} from '../storage/db';
import { newSeed } from '../lib/random';
import { STYLES } from '../engine/styles';

export type Screen = 'home' | 'studio';
export type RecordStage = 'idle' | 'countdown' | 'recording' | 'preview';
export type VocalStage = 'idle' | 'countdown' | 'recording';

export interface GenerationState {
  busy: boolean;
  stage: string;
  progress: number; // 0..1
  error: string | null;
}

interface HistoryEntry {
  clip: VocalClip;
  fx: VocalFxSettings;
}

export const recorder = new MicRecorder();

interface AppState {
  screen: Screen;
  projects: ProjectMeta[];
  projectId: string | null;
  projectName: string;

  // микрофон
  mics: MicInfo[];
  selectedMic: string | undefined;
  inputGain: number;

  // этап 1: запись мелодии
  recordStage: RecordStage;
  recordingBlob: Blob | null;
  recordingBuffer: AudioBuffer | null;

  // анализ и генерация
  analysis: MelodyAnalysis | null;
  genOptions: GenOptions;
  generation: GenerationState;
  score: Score | null;
  beatBuffer: AudioBuffer | null;
  beatBlob: Blob | null;
  beatSource: 'engine' | 'ai' | null;

  // вокал
  vocalStage: VocalStage;
  vocalRawBlob: Blob | null;
  vocalRawBuffer: AudioBuffer | null;
  vocalProcessedBuffer: AudioBuffer | null;
  vocalProcessing: boolean;
  fx: VocalFxSettings;
  fxBypass: boolean;
  clip: VocalClip;
  mix: MixSettings;

  // история (undo/redo) для clip+fx
  history: HistoryEntry[];
  historyIndex: number;

  version: VersionId;
  exporting: string | null;

  ai: AiConfig;
  aiAvailable: boolean | null;

  toast: string | null;

  /* ---- действия ---- */
  init: () => Promise<void>;
  setScreen: (s: Screen) => void;
  setToast: (t: string | null) => void;

  refreshMics: () => Promise<void>;
  selectMic: (id: string | undefined) => void;
  setInputGain: (v: number) => void;

  startMelodyCountdown: () => Promise<void>;
  beginMelodyRecording: () => void;
  cancelCountdown: () => void;
  cancelVocalCountdown: () => void;
  stopMelodyRecording: () => Promise<void>;
  discardRecording: () => void;

  setGenOption: <K extends keyof GenOptions>(k: K, v: GenOptions[K]) => void;
  toggleReference: (id: GenOptions['references'][number]) => void;
  generateBeat: (regenerate?: boolean) => Promise<void>;

  startVocalCountdown: () => Promise<void>;
  beginVocalRecording: () => void;
  stopVocalRecording: () => Promise<void>;
  deleteVocal: () => void;

  applyPreset: (name: string) => void;
  updateFx: (updater: (fx: VocalFxSettings) => VocalFxSettings, reprocess?: boolean) => void;
  setFxBypass: (b: boolean) => void;
  updateClip: (patch: Partial<VocalClip>, commit?: boolean) => void;
  resetClipPosition: () => void;
  commitHistory: () => void;
  undo: () => void;
  redo: () => void;

  setMix: (patch: Partial<MixSettings>) => void;
  setVersion: (v: VersionId) => void;

  exportAudio: (target: ExportTarget, format: AudioFormat, version: VersionId) => Promise<void>;
  exportStem: (group: TrackGroup, format: AudioFormat) => Promise<void>;

  setAi: (patch: Partial<AiConfig>) => void;
  checkAi: () => Promise<void>;

  saveProject: () => Promise<void>;
  openProject: (id: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  newProject: () => void;
  setProjectName: (name: string) => void;
}

const defaultGenOptions = (): GenOptions => ({
  style: 'auto',
  references: [],
  mood: 'auto',
  bpm: undefined,
  seed: newSeed(),
});

function loadAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem('smc-ai-config');
    if (raw) return { ...DEFAULT_AI_CONFIG, ...JSON.parse(raw) };
  } catch { /* noop */ }
  return { ...DEFAULT_AI_CONFIG };
}

async function bufferFromMono(data: Float32Array, sampleRate: number): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const buf = ctx.createBuffer(1, data.length, sampleRate);
  buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return buf;
}

let fxReprocessTimer: ReturnType<typeof setTimeout> | null = null;
let fxLiveTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<AppState>((set, get) => ({
  screen: 'home',
  projects: [],
  projectId: null,
  projectName: 'Новый трек',

  mics: [],
  selectedMic: undefined,
  inputGain: 1,

  recordStage: 'idle',
  recordingBlob: null,
  recordingBuffer: null,

  analysis: null,
  genOptions: defaultGenOptions(),
  generation: { busy: false, stage: '', progress: 0, error: null },
  score: null,
  beatBuffer: null,
  beatBlob: null,
  beatSource: null,

  vocalStage: 'idle',
  vocalRawBlob: null,
  vocalRawBuffer: null,
  vocalProcessedBuffer: null,
  vocalProcessing: false,
  fx: DEFAULT_VOCAL_FX,
  fxBypass: false,
  clip: { ...DEFAULT_CLIP },
  mix: { ...DEFAULT_MIX },

  history: [],
  historyIndex: -1,

  version: 'original',
  exporting: null,

  ai: loadAiConfig(),
  aiAvailable: null,

  toast: null,

  init: async () => {
    const projects = await loadProjects();
    set({ projects });
  },

  setScreen: (screen) => set({ screen }),
  setToast: (toast) => {
    set({ toast });
    if (toast) setTimeout(() => set((s) => (s.toast === toast ? { toast: null } : {})), 3500);
  },

  refreshMics: async () => {
    try {
      const mics = await listMicrophones();
      set({ mics });
    } catch { /* нет разрешения — обновим после первого доступа */ }
  },
  selectMic: (selectedMic) => set({ selectedMic }),
  setInputGain: (inputGain) => {
    set({ inputGain });
    recorder.setInputGain(inputGain);
  },

  /* ---------------- Этап 1: запись мелодии ---------------- */

  startMelodyCountdown: async () => {
    try {
      await recorder.open(get().selectedMic);
      recorder.setInputGain(get().inputGain);
      await get().refreshMics();
      set({ recordStage: 'countdown' });
    } catch (e) {
      get().setToast(`Микрофон недоступен: ${e instanceof Error ? e.message : e}`);
    }
  },

  beginMelodyRecording: () => {
    recorder.start();
    set({ recordStage: 'recording' });
  },

  stopMelodyRecording: async () => {
    const { buffer, wavBlob } = await recorder.stop();
    recorder.close();
    if (buffer.duration < 1.5) {
      set({ recordStage: 'idle' });
      get().setToast('Запись слишком короткая — напойте хотя бы пару секунд');
      return;
    }
    set({ recordStage: 'preview', recordingBlob: wavBlob, recordingBuffer: buffer });
    // фоновый анализ — чтобы сразу показать BPM/тональность и подставить авто-темп
    void (async () => {
      try {
        const mono = await toMonoResampled(buffer, 16000);
        const analysis = await analyzeInWorker(mono, 16000);
        if (get().recordingBuffer === buffer) set({ analysis });
      } catch { /* анализ повторится при генерации */ }
    })();
  },

  cancelCountdown: () => {
    recorder.close();
    set({ recordStage: 'idle' });
  },

  cancelVocalCountdown: () => {
    recorder.close();
    set({ vocalStage: 'idle' });
  },

  discardRecording: () => {
    recorder.close();
    set({ recordStage: 'idle', recordingBlob: null, recordingBuffer: null, analysis: null });
  },

  /* ---------------- Генерация ---------------- */

  setGenOption: (k, v) => set((s) => ({ genOptions: { ...s.genOptions, [k]: v } })),
  toggleReference: (id) =>
    set((s) => ({
      genOptions: {
        ...s.genOptions,
        references: s.genOptions.references.includes(id)
          ? s.genOptions.references.filter((r) => r !== id)
          : [...s.genOptions.references, id],
      },
    })),

  generateBeat: async (regenerate = false) => {
    const st = get();
    const buffer = st.recordingBuffer;
    if (!buffer) return;
    const setGen = (stage: string, progress: number) =>
      set({ generation: { busy: true, stage, progress, error: null } });

    try {
      // новый вариант → новый seed
      const genOptions = regenerate
        ? { ...st.genOptions, seed: newSeed() }
        : st.genOptions;
      set({ genOptions });

      setGen('Анализ мелодии', 0.05);
      let analysis = st.analysis;
      if (!analysis) {
        const mono = await toMonoResampled(buffer, 16000);
        analysis = await analyzeInWorker(mono, 16000);
        set({ analysis });
      }
      if (analysis.notes.length < 2) {
        throw new Error('Не удалось распознать мелодию. Попробуйте напеть громче и отчётливее.');
      }

      setGen('Композиция', 0.25);
      const score = compose(analysis, genOptions);

      // автоназвание нового проекта
      if (get().projectName === 'Новый трек') {
        const styleLabel = STYLES.find((s) => s.id === score.styleUsed)?.label ?? 'Трек';
        set({ projectName: `${styleLabel} · ${score.bpm} BPM` });
      }

      // AI-режим (опционально)
      if (st.ai.enabled && st.ai.consent) {
        setGen('AI-генерация (MusicGen)', 0.3);
        try {
          const prompt = buildPrompt(analysis, genOptions, score.bpm);
          const wav = st.recordingBlob!;
          const { audio } = await generateWithMusicGen(wav, prompt, Math.min(30, analysis.durationSec + 8), st.ai.serverUrl);
          setGen('Декодирование AI-аудио', 0.85);
          const aiBuffer = await decodeBlob(audio);
          const beatBlob = new Blob([encodeWav(audioBufferToWavInput(aiBuffer), 16)], { type: 'audio/wav' });
          set({
            score, beatBuffer: aiBuffer, beatBlob, beatSource: 'ai',
            generation: { busy: false, stage: '', progress: 1, error: null },
            screen: 'studio',
          });
          transport.setBeat(aiBuffer);
          transport.setFx(get().fx, score.bpm);
          get().setToast('Бит сгенерирован AI-моделью MusicGen');
          void get().saveProject();
          return;
        } catch (e) {
          get().setToast(`AI недоступен (${e instanceof Error ? e.message.slice(0, 120) : e}). Использую встроенный движок.`);
        }
      }

      setGen('Синтез инструментов', 0.35);
      const beatBuffer = await renderScore(score, {
        onProgress: (p) => setGen('Синтез инструментов', 0.35 + p * 0.55),
      });
      setGen('Финализация', 0.95);
      const beatBlob = new Blob([encodeWav(audioBufferToWavInput(beatBuffer), 16)], { type: 'audio/wav' });

      // ключ для автотюна — тональность трека
      const fx = {
        ...get().fx,
        preprocess: {
          ...get().fx.preprocess,
          pitchCorrection: { ...get().fx.preprocess.pitchCorrection, key: score.key },
        },
      };

      set({
        score, beatBuffer, beatBlob, beatSource: 'engine', fx,
        generation: { busy: false, stage: '', progress: 1, error: null },
        screen: 'studio',
      });
      transport.setBeat(beatBuffer);
      transport.setFx(fx, score.bpm);
      void get().saveProject();
    } catch (e) {
      set({
        generation: { busy: false, stage: '', progress: 0, error: e instanceof Error ? e.message : String(e) },
      });
    }
  },

  /* ---------------- Этап 4: вокал ---------------- */

  startVocalCountdown: async () => {
    try {
      await recorder.open(get().selectedMic);
      recorder.setInputGain(get().inputGain);
      await get().refreshMics();
      set({ vocalStage: 'countdown' });
    } catch (e) {
      get().setToast(`Микрофон недоступен: ${e instanceof Error ? e.message : e}`);
    }
  },

  beginVocalRecording: () => {
    transport.pause();
    transport.setRate(1);
    transport.setVocal(null); // прошлый дубль не должен звучать во время записи
    set({ version: 'original' });
    transport.play(0);
    recorder.start();
    set({ vocalStage: 'recording' });
  },

  stopVocalRecording: async () => {
    const ctx = getAudioContext();
    const latency = (ctx.outputLatency || 0) + ctx.baseLatency + 0.012;
    const { buffer, wavBlob, startedAtCtxTime } = await recorder.stop();
    recorder.close();
    transport.pause();
    transport.seek(0);
    if (buffer.duration < 1) {
      set({ vocalStage: 'idle' });
      // вернуть прошлый дубль в транспорт (его отключали на время записи)
      transport.setVocal(get().fxBypass ? get().vocalRawBuffer : get().vocalProcessedBuffer);
      get().setToast('Вокал не записан — слишком коротко');
      return;
    }
    // позиция записи относительно старта бита + компенсация задержки вывода
    const beatStart = transport.lastStartCtxTime;
    const skew = Math.max(0, beatStart - startedAtCtxTime) + latency;
    const clip: VocalClip = {
      ...DEFAULT_CLIP,
      offsetSec: 0,
      trimStartSec: Math.min(skew, Math.max(0, buffer.duration - 0.5)),
    };
    set({
      vocalStage: 'idle',
      vocalRawBlob: wavBlob,
      vocalRawBuffer: buffer,
      clip,
      history: [{ clip, fx: get().fx }],
      historyIndex: 0,
    });
    transport.setClip(clip);
    await reprocessVocal(set, get);
    void get().saveProject();
  },

  deleteVocal: () => {
    set({
      vocalRawBlob: null, vocalRawBuffer: null, vocalProcessedBuffer: null,
      clip: { ...DEFAULT_CLIP }, history: [], historyIndex: -1,
    });
    transport.setVocal(null);
    void get().saveProject();
  },

  /* ---------------- Этап 5: обработка ---------------- */

  applyPreset: (name) => {
    const preset = VOCAL_PRESETS[name];
    if (!preset) return;
    const key = get().score?.key ?? get().analysis?.key ?? { tonic: 9, mode: 'minor' as const };
    const fx: VocalFxSettings = {
      ...structuredClone(preset),
      preprocess: {
        ...structuredClone(preset.preprocess),
        pitchCorrection: { ...preset.preprocess.pitchCorrection, key },
      },
    };
    set({ fx });
    transport.setFx(fx, get().score?.bpm ?? 140);
    get().commitHistory();
    void reprocessVocal(set, get);
  },

  updateFx: (updater, reprocess = false) => {
    const fx = updater(structuredClone(get().fx));
    set({ fx });
    // живые параметры цепочки — дебаунс-рестарт транспорта
    if (fxLiveTimer) clearTimeout(fxLiveTimer);
    fxLiveTimer = setTimeout(() => {
      transport.setFx(get().fx, get().score?.bpm ?? 140);
    }, 160);
    if (reprocess) {
      if (fxReprocessTimer) clearTimeout(fxReprocessTimer);
      fxReprocessTimer = setTimeout(() => void reprocessVocal(set, get), 500);
    }
  },

  setFxBypass: (fxBypass) => {
    set({ fxBypass });
    const { vocalRawBuffer, vocalProcessedBuffer } = get();
    transport.setVocalBypass(fxBypass);
    transport.setVocal(fxBypass ? vocalRawBuffer : vocalProcessedBuffer);
  },

  /* ---------------- Этап 6: клип ---------------- */

  updateClip: (patch, commit = false) => {
    const clip = { ...get().clip, ...patch };
    set({ clip });
    transport.setClip(clip);
    if (commit) get().commitHistory();
  },

  resetClipPosition: () => {
    get().updateClip({ offsetSec: 0 }, true);
  },

  commitHistory: () => {
    const { history, historyIndex, clip, fx } = get();
    const entry: HistoryEntry = { clip: { ...clip }, fx: structuredClone(fx) };
    const next = history.slice(0, historyIndex + 1);
    const last = next[next.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(entry)) return;
    next.push(entry);
    if (next.length > 50) next.shift();
    set({ history: next, historyIndex: next.length - 1 });
  },

  undo: () => {
    const { history, historyIndex } = get();
    if (historyIndex <= 0) return;
    const entry = history[historyIndex - 1];
    set({ historyIndex: historyIndex - 1, clip: { ...entry.clip }, fx: structuredClone(entry.fx) });
    transport.setClip(entry.clip);
    transport.setFx(entry.fx, get().score?.bpm ?? 140);
  },

  redo: () => {
    const { history, historyIndex } = get();
    if (historyIndex >= history.length - 1) return;
    const entry = history[historyIndex + 1];
    set({ historyIndex: historyIndex + 1, clip: { ...entry.clip }, fx: structuredClone(entry.fx) });
    transport.setClip(entry.clip);
    transport.setFx(entry.fx, get().score?.bpm ?? 140);
  },

  setMix: (patch) => {
    const mix = { ...get().mix, ...patch };
    set({ mix });
    transport.setMix(mix);
  },

  setVersion: (version) => {
    set({ version });
    transport.setRate(VERSION_RATES[version]);
  },

  /* ---------------- Экспорт ---------------- */

  exportAudio: async (target, format, version) => {
    const st = get();
    if (st.exporting) return;
    const label = `${target}-${version}-${format}`;
    set({ exporting: label });
    try {
      const mixdown = await renderMixdown(
        {
          beat: st.beatBuffer,
          vocal: st.vocalProcessedBuffer ?? st.vocalRawBuffer, // экспорт всегда с обработкой, A/B — только мониторинг
          fx: st.fx,
          clip: st.clip,
          mix: st.mix,
          bpm: st.score?.bpm ?? 140,
        },
        target,
      );
      const rate = VERSION_RATES[version];
      const final = await renderVarispeed(mixdown, rate);
      const blob = await encodeBuffer(final, format);
      const name = st.projectName.replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim() || 'track';
      const suffix = version === 'original' ? '' : `-${version}`;
      const ext = format.startsWith('wav') ? 'wav' : 'mp3';
      const targetName = target === 'full' ? 'Full-Track' : target === 'beat' ? 'Instrumental' : 'Vocal';
      downloadBlob(blob, `${name}-${targetName}${suffix}.${ext}`);
      get().setToast('Файл сохранён');
    } catch (e) {
      get().setToast(`Ошибка экспорта: ${e instanceof Error ? e.message : e}`);
    } finally {
      set({ exporting: null });
    }
  },

  exportStem: async (group, format) => {
    const st = get();
    if (!st.score || st.exporting) return;
    if (st.beatSource === 'ai') {
      get().setToast('Стемы доступны только для битов встроенного движка');
      return;
    }
    set({ exporting: `stem-${group}` });
    try {
      const buffer = await renderScore(st.score, { groups: [group] });
      const blob = await encodeBuffer(buffer, format);
      const name = st.projectName.replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim() || 'track';
      const ext = format.startsWith('wav') ? 'wav' : 'mp3';
      downloadBlob(blob, `${name}-stem-${group}.${ext}`);
      get().setToast('Стем сохранён');
    } catch (e) {
      get().setToast(`Ошибка экспорта: ${e instanceof Error ? e.message : e}`);
    } finally {
      set({ exporting: null });
    }
  },

  /* ---------------- AI ---------------- */

  setAi: (patch) => {
    const ai = { ...get().ai, ...patch };
    set({ ai });
    localStorage.setItem('smc-ai-config', JSON.stringify(ai));
  },
  checkAi: async () => {
    set({ aiAvailable: null });
    const ok = await checkAiServer(get().ai.serverUrl);
    set({ aiAvailable: ok });
  },

  /* ---------------- Проекты ---------------- */

  saveProject: async () => {
    const st = get();
    if (!st.recordingBlob && !st.beatBlob) return;
    const id = st.projectId ?? newProjectId();
    const existing = st.projects.find((p) => p.id === id);
    const meta: ProjectMeta = {
      id,
      name: st.projectName,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      bpm: st.score?.bpm ?? st.analysis?.bpm ?? 0,
      keyName: st.score ? keyName(st.score.key) : st.analysis ? keyName(st.analysis.key) : '',
      styleUsed: st.score?.styleUsed ?? '',
      durationSec: st.beatBuffer?.duration ?? 0,
      analysis: st.analysis,
      genOptions: st.genOptions,
      fx: st.fx,
      clip: st.clip,
      mix: st.mix,
      hasVocal: !!st.vocalRawBlob,
      beatSource: st.beatSource,
    };
    await saveProjectMeta(meta);
    if (st.recordingBlob) await saveBlob(id, 'recording', st.recordingBlob);
    if (st.beatBlob) await saveBlob(id, 'beat', st.beatBlob);
    if (st.vocalRawBlob) await saveBlob(id, 'vocal', st.vocalRawBlob);
    const projects = await loadProjects();
    set({ projectId: id, projects });
  },

  openProject: async (id) => {
    const meta = await loadProject(id);
    if (!meta) return;
    transport.stop();
    const [recBlob, beatBlob, vocalBlob] = await Promise.all([
      loadBlob(id, 'recording'),
      loadBlob(id, 'beat'),
      loadBlob(id, 'vocal'),
    ]);
    const recordingBuffer = recBlob ? await decodeBlob(recBlob) : null;
    const beatBuffer = beatBlob ? await decodeBlob(beatBlob) : null;
    const vocalRawBuffer = vocalBlob ? await decodeBlob(vocalBlob) : null;

    // партитура восстанавливается детерминированно из analysis + genOptions (seed)
    let score: Score | null = null;
    if (meta.analysis && meta.genOptions) {
      try {
        score = compose(meta.analysis, meta.genOptions);
      } catch { /* повреждённый проект — бит всё равно есть */ }
    }

    const clip = meta.clip ?? { ...DEFAULT_CLIP };
    const fx = meta.fx ?? DEFAULT_VOCAL_FX;
    const mix = meta.mix ?? { ...DEFAULT_MIX };

    set({
      screen: beatBuffer ? 'studio' : 'home',
      projectId: id,
      projectName: meta.name,
      recordingBlob: recBlob ?? null,
      recordingBuffer,
      recordStage: recBlob && !beatBuffer ? 'preview' : 'idle',
      analysis: meta.analysis,
      genOptions: meta.genOptions ?? defaultGenOptions(),
      score,
      beatBuffer,
      beatBlob: beatBlob ?? null,
      beatSource: meta.beatSource ?? (score ? 'engine' : beatBuffer ? 'ai' : null),
      vocalRawBlob: vocalBlob ?? null,
      vocalRawBuffer,
      vocalProcessedBuffer: null,
      fx,
      clip,
      mix,
      version: 'original',
      history: [{ clip, fx }],
      historyIndex: 0,
      generation: { busy: false, stage: '', progress: 0, error: null },
    });
    transport.setBeat(beatBuffer);
    transport.setClip(clip);
    transport.setMix(mix);
    transport.setFx(fx, score?.bpm ?? meta.bpm ?? 140);
    transport.setRate(1);
    if (vocalRawBuffer) await reprocessVocal(set, get);
  },

  removeProject: async (id) => {
    await dbDeleteProject(id);
    const projects = await loadProjects();
    set({ projects });
    if (get().projectId === id) get().newProject();
  },

  newProject: () => {
    transport.stop();
    transport.setBeat(null);
    transport.setVocal(null);
    transport.setClip({ ...DEFAULT_CLIP });
    transport.setRate(1);
    recorder.close();
    set({
      screen: 'home',
      projectId: null,
      projectName: 'Новый трек',
      recordStage: 'idle',
      recordingBlob: null,
      recordingBuffer: null,
      analysis: null,
      genOptions: defaultGenOptions(),
      generation: { busy: false, stage: '', progress: 0, error: null },
      score: null,
      beatBuffer: null,
      beatBlob: null,
      beatSource: null,
      vocalStage: 'idle',
      vocalRawBlob: null,
      vocalRawBuffer: null,
      vocalProcessedBuffer: null,
      fx: DEFAULT_VOCAL_FX,
      fxBypass: false,
      clip: { ...DEFAULT_CLIP },
      mix: { ...DEFAULT_MIX },
      history: [],
      historyIndex: -1,
      version: 'original',
    });
  },

  setProjectName: (projectName) => {
    set({ projectName });
  },
}));

/** Предобработка вокала (гейт/де-эссер/автотюн) в воркере + обновление транспорта. */
async function reprocessVocal(
  set: (p: Partial<AppState>) => void,
  get: () => AppState,
): Promise<void> {
  const { vocalRawBuffer, fx, fxBypass } = get();
  if (!vocalRawBuffer) return;
  set({ vocalProcessing: true });
  try {
    const mono = vocalRawBuffer.getChannelData(0).slice();
    const processed = await preprocessVocalInWorker(mono, vocalRawBuffer.sampleRate, fx.preprocess);
    const buffer = await bufferFromMono(processed, vocalRawBuffer.sampleRate);
    set({ vocalProcessedBuffer: buffer });
    transport.setVocal(fxBypass ? vocalRawBuffer : buffer);
    transport.setFx(fx, get().score?.bpm ?? 140);
  } catch (e) {
    get().setToast(`Ошибка обработки вокала: ${e instanceof Error ? e.message : e}`);
  } finally {
    set({ vocalProcessing: false });
  }
}
