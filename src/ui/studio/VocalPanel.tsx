/** Панель вокала: запись под бит, пресеты и ручная настройка эффектов, A/B. */
import { useEffect, useState } from 'react';
import {
  AudioLines, Ear, Headphones, Loader2, Mic, Scissors, SlidersHorizontal,
  Sparkles, Square, Timer, Trash2, Waves,
} from 'lucide-react';
import { useStore, recorder } from '../../state/store';
import { VOCAL_PRESETS } from '../../audio/vocalChain';
import { Countdown, SliderRow, Switch } from '../components';

function LevelMeter() {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setLevel(recorder.isOpen ? recorder.getLevel() : 0), 80);
    return () => clearInterval(t);
  }, []);
  const color = level > 0.9 ? 'var(--rec)' : level > 0.7 ? 'var(--warn)' : 'var(--ok)';
  return (
    <div className="levelmeter">
      <div className="levelmeter__fill" style={{ width: `${Math.round(level * 100)}%`, background: color }} />
    </div>
  );
}

function VocalRecorder() {
  const vocalStage = useStore((s) => s.vocalStage);
  const startCountdown = useStore((s) => s.startVocalCountdown);
  const begin = useStore((s) => s.beginVocalRecording);
  const stop = useStore((s) => s.stopVocalRecording);
  const mics = useStore((s) => s.mics);
  const selectedMic = useStore((s) => s.selectedMic);
  const selectMic = useStore((s) => s.selectMic);
  const inputGain = useStore((s) => s.inputGain);
  const setInputGain = useStore((s) => s.setInputGain);
  const hasVocal = useStore((s) => !!s.vocalRawBuffer);
  const deleteVocal = useStore((s) => s.deleteVocal);
  const cancelVocal = useStore((s) => s.cancelVocalCountdown);

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (vocalStage !== 'recording') return;
    const t = setInterval(() => setElapsed(recorder.recordedSeconds), 200);
    return () => clearInterval(t);
  }, [vocalStage]);

  return (
    <div className="vocalrec">
      {vocalStage === 'idle' && (
        <>
          <div className="vocalrec__main">
            <button className="btn btn--primary" style={{ flex: 1 }} onClick={() => void startCountdown()}>
              <Mic size={15} />
              {hasVocal ? 'Перезаписать вокал' : 'Записать вокал'}
            </button>
            {hasVocal && (
              <button className="iconbtn" onClick={deleteVocal} title="Удалить вокал" aria-label="Удалить вокал">
                <Trash2 size={16} />
              </button>
            )}
          </div>
          {mics.length > 0 && (
            <select
              className="select"
              value={selectedMic ?? ''}
              onChange={(e) => selectMic(e.target.value || undefined)}
              aria-label="Выбор микрофона"
            >
              <option value="">Микрофон по умолчанию</option>
              {mics.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>{m.label}</option>
              ))}
            </select>
          )}
          <SliderRow
            label="Уровень входа"
            min={0.2}
            max={2}
            value={inputGain}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={setInputGain}
          />
          <div className="hint">
            <Headphones size={14} />
            Используйте наушники: без них звук бита попадёт в микрофон и испортит запись.
          </div>
        </>
      )}

      {vocalStage === 'countdown' && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '8px 0' }}>
          <Countdown onDone={begin} />
          <span className="label">Бит запустится автоматически</span>
          <LevelMeter />
          <button className="btn btn--ghost btn--sm" onClick={cancelVocal}>Отмена</button>
        </div>
      )}

      {vocalStage === 'recording' && (
        <>
          <div className="vocalrec__main">
            <span className="recdot" />
            <span className="rectimer" style={{ fontSize: 15 }}>
              <Timer size={14} style={{ marginRight: 4 }} />
              {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}
            </span>
            <button className="btn btn--danger" style={{ marginLeft: 'auto' }} onClick={() => void stop()}>
              <Square size={13} fill="currentColor" />
              Стоп
            </button>
          </div>
          <LevelMeter />
        </>
      )}
    </div>
  );
}

/* ---------------- FX-редактор ---------------- */

function FxEditor() {
  const fx = useStore((s) => s.fx);
  const updateFx = useStore((s) => s.updateFx);
  const commitHistory = useStore((s) => s.commitHistory);
  const vocalProcessing = useStore((s) => s.vocalProcessing);
  const fxBypass = useStore((s) => s.fxBypass);
  const setFxBypass = useStore((s) => s.setFxBypass);
  const applyPreset = useStore((s) => s.applyPreset);

  const commit = () => commitHistory();

  return (
    <>
      <div className="side__sectionhead">
        <span className="label">Обработка голоса</span>
        <div className="ab">
          {vocalProcessing && <Loader2 size={13} className="spin" />}
          <Ear size={13} />
          Оригинал
          <Switch on={fxBypass} onChange={setFxBypass} label="Сравнить с оригиналом" />
        </div>
      </div>

      <div className="presets">
        {Object.keys(VOCAL_PRESETS).map((name) => (
          <button
            key={name}
            className={`preset ${fx.preset === name ? 'preset--on' : ''}`}
            onClick={() => applyPreset(name)}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><SlidersHorizontal size={13} /> Equalizer</span>
        </div>
        <SliderRow label="Срез низа" min={60} max={300} step={5} value={fx.eq.lowCutHz}
          format={(v) => `${Math.round(v)} Гц`}
          onChange={(v) => updateFx((f) => ({ ...f, eq: { ...f.eq, lowCutHz: v } }))} onCommit={commit} />
        <SliderRow label="Низ" min={-8} max={8} step={0.5} value={fx.eq.lowDb}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, eq: { ...f.eq, lowDb: v } }))} onCommit={commit} />
        <SliderRow label="Грязь 450 Гц" min={-8} max={8} step={0.5} value={fx.eq.mudDb}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, eq: { ...f.eq, mudDb: v } }))} onCommit={commit} />
        <SliderRow label="Презенс" min={-8} max={8} step={0.5} value={fx.eq.presenceDb}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, eq: { ...f.eq, presenceDb: v } }))} onCommit={commit} />
        <SliderRow label="Воздух" min={-8} max={8} step={0.5} value={fx.eq.airDb}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, eq: { ...f.eq, airDb: v } }))} onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><AudioLines size={13} /> Compressor</span>
        </div>
        <SliderRow label="Компрессия" min={0} max={1} value={fx.compressor.amount}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, compressor: { ...f.compressor, amount: v } }))} onCommit={commit} />
        <SliderRow label="Усиление" min={0} max={12} step={0.5} value={fx.compressor.makeupDb}
          format={(v) => `+${v.toFixed(1)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, compressor: { ...f.compressor, makeupDb: v } }))} onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><Waves size={13} /> Reverb</span>
        </div>
        <SliderRow label="Интенсивность" min={0} max={0.6} value={fx.reverb.mix}
          format={(v) => `${Math.round((v / 0.6) * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, reverb: { ...f.reverb, mix: v } }))} onCommit={commit} />
        <SliderRow label="Размер" min={0} max={1} value={fx.reverb.size}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, reverb: { ...f.reverb, size: v } }))} onCommit={commit} />
        <SliderRow label="Пре-делэй" min={0} max={120} step={5} value={fx.reverb.predelayMs}
          format={(v) => `${Math.round(v)} мс`}
          onChange={(v) => updateFx((f) => ({ ...f, reverb: { ...f.reverb, predelayMs: v } }))} onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><Timer size={13} /> Delay</span>
        </div>
        <SliderRow label="Интенсивность" min={0} max={0.5} value={fx.delay.mix}
          format={(v) => `${Math.round((v / 0.5) * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, delay: { ...f.delay, mix: v } }))} onCommit={commit} />
        <div className="sliderrow">
          <span className="sliderrow__label">Время</span>
          <select
            className="select"
            style={{ height: 28, fontSize: 12 }}
            value={fx.delay.division}
            onChange={(e) => { updateFx((f) => ({ ...f, delay: { ...f.delay, division: e.target.value as typeof fx.delay.division } })); commit(); }}
          >
            <option value="1/4">1/4</option>
            <option value="1/8">1/8</option>
            <option value="1/8d">1/8 с точкой</option>
          </select>
          <span />
        </div>
        <SliderRow label="Отражения" min={0} max={0.8} value={fx.delay.feedback}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, delay: { ...f.delay, feedback: v } }))} onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><Scissors size={13} /> Noise Gate</span>
          <Switch
            on={fx.preprocess.gate.enabled}
            onChange={(v) => { updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, gate: { ...f.preprocess.gate, enabled: v } } }), true); commit(); }}
            label="Noise gate"
          />
        </div>
        <SliderRow label="Порог" min={-70} max={-20} step={1} value={fx.preprocess.gate.thresholdDb}
          disabled={!fx.preprocess.gate.enabled}
          format={(v) => `${Math.round(v)} дБ`}
          onChange={(v) => updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, gate: { ...f.preprocess.gate, thresholdDb: v } } }), true)}
          onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><AudioLines size={13} /> De-esser</span>
          <Switch
            on={fx.preprocess.deesser.enabled}
            onChange={(v) => { updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, deesser: { ...f.preprocess.deesser, enabled: v } } }), true); commit(); }}
            label="De-esser"
          />
        </div>
        <SliderRow label="Сила" min={0} max={1} value={fx.preprocess.deesser.amount}
          disabled={!fx.preprocess.deesser.enabled}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, deesser: { ...f.preprocess.deesser, amount: v } } }), true)}
          onCommit={commit} />
      </div>

      <div className="fxgroup">
        <div className="fxgroup__head">
          <span className="fxgroup__title"><Sparkles size={13} /> Pitch Correction</span>
          <Switch
            on={fx.preprocess.pitchCorrection.enabled}
            onChange={(v) => { updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, pitchCorrection: { ...f.preprocess.pitchCorrection, enabled: v } } }), true); commit(); }}
            label="Автотюн"
          />
        </div>
        <SliderRow label="Сила" min={0.1} max={1} value={fx.preprocess.pitchCorrection.strength}
          disabled={!fx.preprocess.pitchCorrection.enabled}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => updateFx((f) => ({ ...f, preprocess: { ...f.preprocess, pitchCorrection: { ...f.preprocess.pitchCorrection, strength: v } } }), true)}
          onCommit={commit} />
        <div className="hint" style={{ marginTop: 2 }}>
          <Sparkles size={13} />
          Коррекция тянет голос к нотам тональности трека. Базовый алгоритм — лучше всего работает при небольшой расстройке.
        </div>
      </div>
    </>
  );
}

export function VocalPanel() {
  const hasVocal = useStore((s) => !!s.vocalRawBuffer);
  const hasBeat = useStore((s) => !!s.beatBuffer);

  return (
    <>
      <div className="side__section">
        <span className="label">Запись вокала</span>
        {hasBeat ? <VocalRecorder /> : (
          <div className="hint"><Mic size={14} />Сначала создайте бит.</div>
        )}
      </div>
      {hasVocal && (
        <div className="side__section">
          <FxEditor />
        </div>
      )}
    </>
  );
}
