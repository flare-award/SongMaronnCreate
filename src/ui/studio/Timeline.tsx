/** Таймлайн: дорожка бита и вокальный клип (drag/trim/pan/volume) + плейхед. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Music2, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { useStore } from '../../state/store';
import { transport } from '../../audio/player';
import { BufferWave } from '../waveforms';
import { SliderRow } from '../components';

function usePlayhead(duration: number) {
  const [pos, setPos] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setPos(transport.position);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return Math.min(pos, duration);
}

export function Timeline() {
  const beatBuffer = useStore((s) => s.beatBuffer);
  const vocalBuffer = useStore((s) => s.vocalRawBuffer);
  const clip = useStore((s) => s.clip);
  const updateClip = useStore((s) => s.updateClip);
  const mix = useStore((s) => s.mix);
  const setMix = useStore((s) => s.setMix);
  const resetClipPosition = useStore((s) => s.resetClipPosition);

  const laneRef = useRef<HTMLDivElement>(null);
  const duration = Math.max(beatBuffer?.duration ?? 0, 1);
  const playheadSec = usePlayhead(duration);

  const secToPct = useCallback((sec: number) => `${(sec / duration) * 100}%`, [duration]);

  /* drag клипа и trim-ручки */
  const dragState = useRef<{ mode: 'move' | 'trimL' | 'trimR'; startX: number; orig: typeof clip } | null>(null);

  const onPointerDown = (mode: 'move' | 'trimL' | 'trimR') => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragState.current = { mode, startX: e.clientX, orig: { ...clip } };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = dragState.current;
    const lane = laneRef.current;
    if (!st || !lane || !vocalBuffer) return;
    const pxPerSec = lane.clientWidth / duration;
    const dSec = (e.clientX - st.startX) / pxPerSec;
    const vocalDur = vocalBuffer.duration;
    const trimEnd = st.orig.trimEndSec > 0 ? st.orig.trimEndSec : vocalDur;

    if (st.mode === 'move') {
      const next = Math.max(-2, Math.min(duration - 0.25, st.orig.offsetSec + dSec));
      updateClip({ offsetSec: Math.round(next * 1000) / 1000 });
    } else if (st.mode === 'trimL') {
      const nextTrim = Math.max(0, Math.min(trimEnd - 0.2, st.orig.trimStartSec + dSec));
      // держим позицию звука на месте: offset двигается вместе с trim
      updateClip({
        trimStartSec: Math.round(nextTrim * 1000) / 1000,
        offsetSec: Math.round((st.orig.offsetSec + (nextTrim - st.orig.trimStartSec)) * 1000) / 1000,
      });
    } else {
      const nextEnd = Math.max(st.orig.trimStartSec + 0.2, Math.min(vocalDur, trimEnd + dSec));
      updateClip({ trimEndSec: Math.round(nextEnd * 1000) / 1000 });
    }
  };

  const onPointerUp = () => {
    if (dragState.current) {
      dragState.current = null;
      updateClip({}, true); // commit в историю
    }
  };

  const seekFromLane = (e: React.MouseEvent) => {
    const lane = laneRef.current;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    transport.seek(frac * duration);
  };

  const clipLen = vocalBuffer
    ? Math.max(0.1, (clip.trimEndSec > 0 ? clip.trimEndSec : vocalBuffer.duration) - clip.trimStartSec)
    : 0;

  return (
    <div className="timeline">
      <div className="timeline__head">
        <span className="label">Дорожки</span>
        <div className="timeline__tools">
          {vocalBuffer && clip.offsetSec !== 0 && (
            <button className="btn btn--sm btn--ghost" onClick={resetClipPosition} title="Вернуть вокал в начало">
              <RotateCcw size={13} />
              Сбросить позицию
            </button>
          )}
        </div>
      </div>

      {/* Дорожка бита */}
      <div className="track">
        <div className="track__ctl">
          <div className="track__name">
            <span className="track__dot" style={{ background: 'var(--beat-track)' }} />
            <Music2 size={14} />
            Бит
          </div>
          <div className="track__minirow">
            <Volume2 size={13} />
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.01}
              value={mix.beatGain}
              onChange={(e) => setMix({ beatGain: Number(e.target.value) })}
              aria-label="Громкость бита"
            />
          </div>
        </div>
        <div className="track__lane" ref={laneRef} onClick={seekFromLane}>
          {beatBuffer ? (
            <div className="clip clip--beat" style={{ left: 0, width: '100%' }}>
              <BufferWave buffer={beatBuffer} color="rgba(165, 147, 255, 0.8)" />
            </div>
          ) : (
            <div className="lane-empty">Бит ещё не создан</div>
          )}
          <div className="playhead" style={{ left: secToPct(playheadSec) }} />
        </div>
      </div>

      {/* Дорожка вокала */}
      <div className="track">
        <div className="track__ctl">
          <div className="track__name">
            <span className="track__dot" style={{ background: 'var(--vocal-track)' }} />
            <Mic size={14} />
            Вокал
            <button
              className="iconbtn"
              style={{ width: 24, height: 24, marginLeft: 'auto' }}
              onClick={() => updateClip({ muted: !clip.muted }, true)}
              title={clip.muted ? 'Включить вокал' : 'Заглушить вокал'}
              aria-label="Mute вокала"
            >
              {clip.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
          </div>
          <SliderRow
            label="Громкость"
            min={0}
            max={1.5}
            value={clip.gain}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => updateClip({ gain: v })}
            onCommit={() => updateClip({}, true)}
          />
          <SliderRow
            label="Панорама"
            min={-1}
            max={1}
            value={clip.pan}
            format={(v) => (Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)}
            onChange={(v) => updateClip({ pan: Math.abs(v) < 0.04 ? 0 : v })}
            onCommit={() => updateClip({}, true)}
          />
        </div>
        <div
          className="track__lane"
          onClick={seekFromLane}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {vocalBuffer ? (
            <div
              className="clip clip--vocal"
              style={{
                left: secToPct(Math.max(0, clip.offsetSec)),
                width: secToPct(clipLen),
                opacity: clip.muted ? 0.35 : 1,
              }}
              onPointerDown={onPointerDown('move')}
              onClick={(e) => e.stopPropagation()}
              title="Перетащите, чтобы сдвинуть вокал. Ручки по краям — обрезка."
            >
              <BufferWave
                buffer={vocalBuffer}
                color="rgba(76, 195, 232, 0.85)"
                trimStartSec={clip.trimStartSec}
                trimEndSec={clip.trimEndSec > 0 ? clip.trimEndSec : undefined}
              />
              <div className="clip__handle clip__handle--l" onPointerDown={onPointerDown('trimL')} />
              <div className="clip__handle clip__handle--r" onPointerDown={onPointerDown('trimR')} />
            </div>
          ) : (
            <div className="lane-empty">
              <Mic size={13} />
              Запишите вокал на панели справа
            </div>
          )}
          <div className="playhead" style={{ left: secToPct(playheadSec) }} />
        </div>
      </div>
    </div>
  );
}
