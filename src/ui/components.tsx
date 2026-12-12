import { useEffect, useRef, useState } from 'react';

/* ---------------- Слайдер с подписью и значением ---------------- */

export function SliderRow(props: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  onCommit?: () => void;
  disabled?: boolean;
}) {
  const { label, min, max, step = 0.01, value, format, onChange, onCommit, disabled } = props;
  return (
    <div className="sliderrow" style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
      <span className="sliderrow__label" title={label}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') onCommit?.(); }}
      />
      <span className="sliderrow__value">{format ? format(value) : value.toFixed(2)}</span>
    </div>
  );
}

/* ---------------- Сегментный переключатель ---------------- */

export function Segmented<T extends string>(props: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  accent?: boolean;
}) {
  return (
    <div className="seg" role="tablist">
      {props.items.map((it) => (
        <button
          key={it.id}
          role="tab"
          aria-selected={props.value === it.id}
          className={`seg__item ${props.value === it.id ? 'seg__item--on' : ''} ${props.accent ? 'seg__item--accent' : ''}`}
          onClick={() => props.onChange(it.id)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Переключатель ---------------- */

export function Switch(props: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      className={`switch ${props.on ? 'switch--on' : ''}`}
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      onClick={() => props.onChange(!props.on)}
    />
  );
}

/* ---------------- Обратный отсчёт ---------------- */

export function Countdown(props: { seconds?: number; onDone: () => void }) {
  const { seconds = 3, onDone } = props;
  const [n, setN] = useState(seconds);
  const doneRef = useRef(false);
  useEffect(() => {
    if (n <= 0) {
      if (!doneRef.current) {
        doneRef.current = true;
        onDone();
      }
      return;
    }
    const t = setTimeout(() => setN((v) => v - 1), 850);
    return () => clearTimeout(t);
  }, [n, onDone]);
  return <div className="countnum" key={n}>{n > 0 ? n : ''}</div>;
}

/* ---------------- Форматирование времени ---------------- */

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const d = Math.floor((sec % 1) * 10);
  return `${m}:${s.toString().padStart(2, '0')}.${d}`;
}

export function fmtTimeShort(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
