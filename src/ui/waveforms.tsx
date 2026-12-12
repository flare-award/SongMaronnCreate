/** Канвас-визуализации: живая волна записи, волна буфера, спектр воспроизведения. */
import { useEffect, useRef } from 'react';
import { recorder } from '../state/store';
import { transport } from '../audio/player';

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let raf = 0;
    const render = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) {
        raf = requestAnimationFrame(render);
        return;
      }
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(ctx, w, h);
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** Живая волна с микрофона (во время записи). */
export function LiveWaveform() {
  const dataRef = useRef(new Float32Array(2048));
  const historyRef = useRef<number[]>([]);
  const ref = useCanvas((ctx, w, h) => {
    recorder.getWaveform(dataRef.current);
    const data = dataRef.current;
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    const hist = historyRef.current;
    hist.push(peak);
    const maxBars = Math.floor(w / 4);
    while (hist.length > maxBars) hist.shift();

    ctx.clearRect(0, 0, w, h);
    const mid = h / 2;
    ctx.fillStyle = 'rgba(255, 90, 90, 0.85)';
    for (let i = 0; i < hist.length; i++) {
      const x = w - (hist.length - i) * 4;
      const bh = Math.max(2, hist[i] * (h - 16));
      ctx.beginPath();
      ctx.roundRect(x, mid - bh / 2, 2.5, bh, 2);
      ctx.fill();
    }
  }, []);
  return <canvas ref={ref} />;
}

/** Статичная волна аудиобуфера (рисуется один раз). */
export function BufferWave(props: { buffer: AudioBuffer; color: string; trimStartSec?: number; trimEndSec?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 80;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const data = props.buffer.getChannelData(0);
    const sr = props.buffer.sampleRate;
    const s0 = Math.floor((props.trimStartSec ?? 0) * sr);
    const s1 = Math.min(data.length, props.trimEndSec && props.trimEndSec > 0 ? Math.floor(props.trimEndSec * sr) : data.length);
    const span = Math.max(1, s1 - s0);
    const cols = Math.max(1, Math.floor(w / 2));
    const step = span / cols;
    const mid = h / 2;
    ctx.fillStyle = props.color;
    for (let c = 0; c < cols; c++) {
      const start = s0 + Math.floor(c * step);
      const end = Math.min(s1, start + Math.ceil(step));
      let peak = 0;
      const stride = Math.max(1, Math.floor((end - start) / 40));
      for (let i = start; i < end; i += stride) peak = Math.max(peak, Math.abs(data[i]));
      const bh = Math.max(1.5, peak * (h - 10));
      ctx.fillRect(c * 2, mid - bh / 2, 1.4, bh);
    }
  }, [props.buffer, props.color, props.trimStartSec, props.trimEndSec]);
  return <canvas ref={ref} style={{ width: '100%', height: '100%' }} />;
}

/** Частотная визуализация играющего микса. */
export function SpectrumViz() {
  const ref = useCanvas((ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const analyser = transport.getAnalyser();
    const bars = Math.min(96, Math.floor(w / 9));
    if (!analyser) {
      // спокойное статичное состояние
      ctx.fillStyle = 'rgba(143, 123, 255, 0.14)';
      for (let i = 0; i < bars; i++) {
        const x = (i + 0.5) * (w / bars);
        ctx.beginPath();
        ctx.roundRect(x - 2, h - 10, 4, 4, 2);
        ctx.fill();
      }
      return;
    }
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    for (let i = 0; i < bars; i++) {
      // логарифмическое распределение частот
      const f0 = Math.pow(i / bars, 1.8);
      const f1 = Math.pow((i + 1) / bars, 1.8);
      const i0 = Math.floor(f0 * data.length * 0.75);
      const i1 = Math.max(i0 + 1, Math.floor(f1 * data.length * 0.75));
      let v = 0;
      for (let j = i0; j < i1; j++) v = Math.max(v, data[j]);
      const amp = Math.pow(v / 255, 1.3);
      const bh = Math.max(4, amp * (h - 14));
      const x = (i + 0.5) * (w / bars);
      const alpha = 0.25 + amp * 0.75;
      ctx.fillStyle = `rgba(143, 123, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.roundRect(x - 2.5, h - 6 - bh, 5, bh, 2.5);
      ctx.fill();
    }
  }, []);
  return <canvas ref={ref} />;
}
