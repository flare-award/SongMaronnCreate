/** Студия: шапка, транспорт, визуализация, таймлайн + боковая панель. */
import { useEffect, useState } from 'react';
import {
  ArrowLeft, Pause, Play, Redo2, RefreshCw, Save, Undo2, Volume2,
} from 'lucide-react';
import { useStore } from '../state/store';
import { transport } from '../audio/player';
import { Segmented, fmtTime, fmtTimeShort } from './components';
import { SpectrumViz } from './waveforms';
import { Timeline } from './studio/Timeline';
import { VocalPanel } from './studio/VocalPanel';
import { ExportPanel } from './studio/ExportPanel';
import { VERSION_LABELS, type VersionId } from '../audio/export';
import { STYLES } from '../engine/styles';
import { keyName } from '../lib/theory';

function useTransportTime() {
  const [state, setState] = useState({ pos: 0, playing: false });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setState({ pos: transport.position, playing: transport.isPlaying });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return state;
}

function TransportBar() {
  const { pos, playing } = useTransportTime();
  const mix = useStore((s) => s.mix);
  const setMix = useStore((s) => s.setMix);
  const generation = useStore((s) => s.generation);
  const generate = useStore((s) => s.generateBeat);
  const vocalStage = useStore((s) => s.vocalStage);
  const duration = Math.max(1, transport.duration);

  const toggle = () => {
    if (playing) transport.pause();
    else transport.play(pos >= duration - 0.05 ? 0 : undefined);
  };

  return (
    <div className="transport">
      <button className="playbtn" onClick={toggle} aria-label={playing ? 'Пауза' : 'Играть'} disabled={vocalStage === 'recording'}>
        {playing ? <Pause size={21} /> : <Play size={21} style={{ marginLeft: 2 }} />}
      </button>
      <span className="transport__time">
        {fmtTime(pos)} / {fmtTimeShort(duration)}
      </span>
      <div className="transport__seek">
        <input
          type="range"
          min={0}
          max={duration}
          step={0.01}
          value={Math.min(pos, duration)}
          onChange={(e) => transport.seek(Number(e.target.value))}
          aria-label="Позиция воспроизведения"
        />
      </div>
      <div className="transport__vol">
        <Volume2 size={15} />
        <input
          type="range"
          min={0}
          max={1.3}
          step={0.01}
          value={mix.masterGain}
          onChange={(e) => setMix({ masterGain: Number(e.target.value) })}
          aria-label="Общая громкость"
        />
      </div>
      <button
        className="btn"
        onClick={() => void generate(true)}
        disabled={generation.busy || vocalStage !== 'idle'}
        title="Создать другой вариант бита из той же записи"
      >
        <RefreshCw size={14} className={generation.busy ? 'spin' : undefined} />
        Другой вариант
      </button>
    </div>
  );
}

export function StudioScreen() {
  const setScreen = useStore((s) => s.setScreen);
  const projectName = useStore((s) => s.projectName);
  const setProjectName = useStore((s) => s.setProjectName);
  const saveProject = useStore((s) => s.saveProject);
  const score = useStore((s) => s.score);
  const beatSource = useStore((s) => s.beatSource);
  const version = useStore((s) => s.version);
  const setVersion = useStore((s) => s.setVersion);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const history = useStore((s) => s.history);
  const historyIndex = useStore((s) => s.historyIndex);
  const generation = useStore((s) => s.generation);
  const vocalStage = useStore((s) => s.vocalStage);
  const setToast = useStore((s) => s.setToast);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (useStore.getState().vocalStage !== 'idle') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (transport.isPlaying) transport.pause();
        else transport.play();
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const styleLabel = score ? STYLES.find((s) => s.id === score.styleUsed)?.label : null;

  return (
    <div className="studio">
      <header className="studio__header">
        <button className="iconbtn" onClick={() => { transport.pause(); setScreen('home'); }} aria-label="Назад">
          <ArrowLeft size={17} />
        </button>
        <input
          className="studio__name"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          onBlur={() => void saveProject()}
          aria-label="Название проекта"
        />
        <div className="studio__badges">
          {score && <span className="badge">{score.bpm} BPM</span>}
          {score && <span className="badge">{keyName(score.key)}</span>}
          {styleLabel && <span className="badge">{styleLabel}</span>}
          {beatSource === 'ai' && <span className="badge" style={{ color: 'var(--accent-strong)' }}>AI</span>}
        </div>
        <div className="studio__spacer" />
        <Segmented<VersionId>
          items={(Object.keys(VERSION_LABELS) as VersionId[]).map((v) => ({ id: v, label: VERSION_LABELS[v] }))}
          value={version}
          onChange={(v) => { if (vocalStage === 'idle') setVersion(v); }}
          accent
        />
        <button className="iconbtn" onClick={undo} disabled={historyIndex <= 0} aria-label="Отменить" title="Отменить (Ctrl+Z)">
          <Undo2 size={16} />
        </button>
        <button className="iconbtn" onClick={redo} disabled={historyIndex >= history.length - 1} aria-label="Повторить" title="Повторить (Ctrl+Y)">
          <Redo2 size={16} />
        </button>
        <button
          className="iconbtn"
          onClick={() => { void saveProject().then(() => setToast('Проект сохранён')); }}
          aria-label="Сохранить проект"
          title="Сохранить проект"
        >
          <Save size={16} />
        </button>
      </header>

      <div className="studio__body">
        <main className="studio__main">
          <TransportBar />
          <div className="viz">
            <SpectrumViz />
          </div>
          <Timeline />
        </main>
        <aside className="studio__side">
          <VocalPanel />
          <ExportPanel />
        </aside>
      </div>

      {generation.busy && (
        <div className="overlay">
          <div className="card genprogress">
            <RefreshCw className="spin" size={26} color="var(--accent)" />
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
