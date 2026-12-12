import { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform, Check, Loader2, Mic, Pause, Play, RefreshCw, Settings2,
  Square, Trash2, Wand2, X,
} from 'lucide-react';
import { useStore, recorder } from '../state/store';
import { STYLES, REFERENCES, MOODS } from '../engine/styles';
import { Countdown, Segmented, Switch, fmtTime } from './components';
import { LiveWaveform, BufferWave } from './waveforms';
import { getAudioContext } from '../audio/context';
import { keyName } from '../lib/theory';

/* ---------------- Прослушивание записи ---------------- */

function PreviewPlayer({ buffer }: { buffer: AudioBuffer }) {
  const [playing, setPlaying] = useState(false);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);

  const stop = () => {
    try { srcRef.current?.stop(); } catch { /* noop */ }
    srcRef.current = null;
    setPlaying(false);
  };

  useEffect(() => stop, [buffer]);

  const toggle = () => {
    if (playing) {
      stop();
      return;
    }
    const ctx = getAudioContext();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.onended = () => { setPlaying(false); srcRef.current = null; };
    src.start();
    srcRef.current = src;
    setPlaying(true);
  };

  return (
    <button className="btn" onClick={toggle}>
      {playing ? <Pause size={15} /> : <Play size={15} />}
      {playing ? 'Пауза' : 'Прослушать'}
    </button>
  );
}

/* ---------------- Настройки генерации ---------------- */

function GenSettings() {
  const genOptions = useStore((s) => s.genOptions);
  const analysis = useStore((s) => s.analysis);
  const setGenOption = useStore((s) => s.setGenOption);
  const toggleReference = useStore((s) => s.toggleReference);
  const ai = useStore((s) => s.ai);
  const aiAvailable = useStore((s) => s.aiAvailable);
  const setAi = useStore((s) => s.setAi);
  const checkAi = useStore((s) => s.checkAi);

  const autoBpm = analysis?.bpm;

  return (
    <div className="genset card">
      <div className="genset__row">
        <span className="label">Стиль</span>
        <div className="genset__chips">
          {STYLES.map((s) => (
            <button
              key={s.id}
              className={`chip ${genOptions.style === s.id ? 'chip--on' : ''}`}
              title={s.hint}
              onClick={() => setGenOption('style', s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="genset__row">
        <span className="label">Референсы звучания</span>
        <div className="genset__chips">
          {REFERENCES.map((r) => (
            <button
              key={r.id}
              className={`chip ${genOptions.references.includes(r.id) ? 'chip--on' : ''}`}
              title={r.hint}
              onClick={() => toggleReference(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="genset__row">
        <span className="label">Настроение</span>
        <Segmented
          items={MOODS.map((m) => ({ id: m.id, label: m.label }))}
          value={genOptions.mood}
          onChange={(v) => setGenOption('mood', v)}
        />
      </div>

      <div className="genset__row">
        <span className="label">Темп</span>
        <div className="genset__inline">
          <button
            className={`chip ${genOptions.bpm === undefined ? 'chip--on' : ''}`}
            onClick={() => setGenOption('bpm', undefined)}
          >
            Авто{autoBpm ? ` · ${autoBpm} BPM` : ''}
          </button>
          <input
            type="range"
            min={70}
            max={180}
            step={1}
            style={{ width: 180 }}
            value={genOptions.bpm ?? autoBpm ?? 140}
            onChange={(e) => setGenOption('bpm', Number(e.target.value))}
          />
          <span className="badge">{genOptions.bpm ?? autoBpm ?? '—'} BPM</span>
        </div>
      </div>

      <hr className="divider" />

      <div className="genset__row">
        <div className="side__sectionhead">
          <span className="label">AI-генерация (MusicGen)</span>
          <Switch on={ai.enabled} onChange={(v) => { setAi({ enabled: v }); if (v) void checkAi(); }} label="AI-генерация" />
        </div>
        {ai.enabled && (
          <>
            <div className="genset__inline">
              <input
                className="textinput"
                style={{ flex: 1, minWidth: 200 }}
                value={ai.serverUrl}
                placeholder="http://localhost:8787"
                onChange={(e) => setAi({ serverUrl: e.target.value })}
                onBlur={() => void checkAi()}
              />
              <span className="badge" style={{ color: aiAvailable ? 'var(--ok)' : aiAvailable === false ? 'var(--rec)' : undefined }}>
                {aiAvailable === null ? 'проверка…' : aiAvailable ? 'сервер доступен' : 'недоступен'}
              </span>
            </div>
            <label className="hint" style={{ cursor: 'pointer', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={ai.consent}
                onChange={(e) => setAi({ consent: e.target.checked })}
                style={{ accentColor: 'var(--accent)' }}
              />
              <span>
                Согласен(на) отправить мою запись на внешний сервис Replicate (meta/musicgen).
                Нужен платный API-токен — см. server/README. Без согласия используется встроенный движок.
              </span>
            </label>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- Главный экран ---------------- */

export function HomeScreen() {
  const stage = useStore((s) => s.recordStage);
  const recordingBuffer = useStore((s) => s.recordingBuffer);
  const analysis = useStore((s) => s.analysis);
  const projects = useStore((s) => s.projects);
  const generation = useStore((s) => s.generation);
  const startCountdown = useStore((s) => s.startMelodyCountdown);
  const beginRecording = useStore((s) => s.beginMelodyRecording);
  const stopRecording = useStore((s) => s.stopMelodyRecording);
  const discard = useStore((s) => s.discardRecording);
  const cancelCountdown = useStore((s) => s.cancelCountdown);
  const generate = useStore((s) => s.generateBeat);
  const openProject = useStore((s) => s.openProject);
  const removeProject = useStore((s) => s.removeProject);
  const [showSettings, setShowSettings] = useState(stage === 'preview');

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (stage !== 'recording') return;
    const t = setInterval(() => setElapsed(recorder.recordedSeconds), 100);
    return () => clearInterval(t);
  }, [stage]);

  useEffect(() => {
    if (stage === 'preview') setShowSettings(true);
  }, [stage]);

  return (
    <div className="home">
      <div className="home__inner">
        <div className="home__top">
          <div className="brand">
            <div className="brand__logo"><AudioWaveform size={17} /></div>
            SongMaronn Create
          </div>
        </div>

        {stage === 'idle' && (
          <section className="hero">
            <h1 className="hero__title">Напой мелодию — получи трек</h1>
            <p className="hero__sub">
              Запиши голосом любую мелодию, и движок создаст на её основе полноценный бит.
              Затем запиши вокал, обработай и скачай готовый трек.
            </p>
            <button className="recbtn" onClick={() => void startCountdown()} aria-label="Начать запись">
              <Mic size={44} strokeWidth={1.8} />
            </button>
            <span className="label">Нажми и напой</span>
          </section>
        )}

        {stage === 'countdown' && (
          <section className="hero">
            <div className="recpanel">
              <Countdown onDone={beginRecording} />
              <span className="label">Приготовься петь</span>
              <button className="btn btn--ghost btn--sm" onClick={cancelCountdown}>Отмена</button>
            </div>
          </section>
        )}

        {stage === 'recording' && (
          <section className="hero">
            <div className="recpanel">
              <div className="rectimer">
                <span className="recdot" />
                {fmtTime(elapsed)}
              </div>
              <div className="wavebox">
                <LiveWaveform />
              </div>
              <button className="stopbtn" onClick={() => void stopRecording()} aria-label="Остановить запись">
                <Square size={26} fill="currentColor" />
              </button>
              <span className="label">Пой — останови, когда закончишь</span>
            </div>
          </section>
        )}

        {stage === 'preview' && recordingBuffer && (
          <section className="hero">
            <div className="recpanel">
              <div className="wavebox" style={{ height: 110 }}>
                <BufferWave buffer={recordingBuffer} color="rgba(233, 234, 238, 0.75)" />
              </div>
              <div className="genset__inline" style={{ justifyContent: 'center' }}>
                <span className="badge">{fmtTime(recordingBuffer.duration)}</span>
                {analysis && (
                  <>
                    <span className="badge">{analysis.bpm} BPM</span>
                    <span className="badge">{keyName(analysis.key)}</span>
                    <span className="badge">{analysis.notes.length} нот</span>
                  </>
                )}
              </div>
              <div className="previewrow">
                <PreviewPlayer buffer={recordingBuffer} />
                <button className="btn" onClick={discard}>
                  <RefreshCw size={15} />
                  Перезаписать
                </button>
                <button
                  className={`btn ${showSettings ? '' : 'btn--ghost'}`}
                  onClick={() => setShowSettings(!showSettings)}
                >
                  <Settings2 size={15} />
                  Настройки
                </button>
                <button className="btn btn--primary" onClick={() => void generate(false)}>
                  <Wand2 size={15} />
                  Создать бит
                </button>
              </div>
              {generation.error && (
                <div className="hint" style={{ color: 'var(--rec)' }}>
                  <X size={14} />
                  {generation.error}
                </div>
              )}
              {showSettings && <GenSettings />}
            </div>
          </section>
        )}

        {projects.length > 0 && stage === 'idle' && (
          <section className="projects">
            <span className="label">Мои проекты</span>
            <div className="projects__grid">
              {projects.map((p) => (
                <div key={p.id} className="card projcard" onClick={() => void openProject(p.id)} role="button" tabIndex={0}>
                  <div className="projcard__row">
                    <span className="projcard__name">{p.name}</span>
                    <button
                      className="iconbtn"
                      style={{ width: 28, height: 28 }}
                      aria-label="Удалить проект"
                      onClick={(e) => { e.stopPropagation(); void removeProject(p.id); }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="projcard__meta">
                    {p.bpm > 0 && <span className="badge">{p.bpm} BPM</span>}
                    {p.keyName && <span className="badge">{p.keyName}</span>}
                    {p.hasVocal && <span className="badge"><Check size={11} /> вокал</span>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {generation.busy && (
        <div className="overlay">
          <div className="card genprogress">
            <Loader2 className="spin" size={28} color="var(--accent)" />
            <div className="genprogress__bar">
              <div className="genprogress__fill" style={{ width: `${Math.round(generation.progress * 100)}%` }} />
            </div>
            <span className="genprogress__stage">{generation.stage}</span>
          </div>
        </div>
      )}
    </div>
  );
}
