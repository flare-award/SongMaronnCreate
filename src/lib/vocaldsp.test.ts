import { describe, expect, it } from 'vitest';
import { deEss, noiseGate, pitchCorrect } from './vocaldsp';
import { encodeWav, decodeWav } from './wav';
import { encodeMp3 } from './mp3';
import { trackPitch } from './pitch';

function sine(freq: number, durSec: number, sr: number, amp = 0.4): Float32Array {
  const out = new Float32Array(Math.floor(durSec * sr));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

describe('noiseGate', () => {
  it('silences quiet noise and keeps loud signal', () => {
    const sr = 16000;
    const sig = new Float32Array(sr * 2);
    // первая секунда — тихий шум (-60 дБ), вторая — громкий тон
    for (let i = 0; i < sr; i++) sig[i] = (Math.random() * 2 - 1) * 0.001;
    const tone = sine(220, 1, sr, 0.3);
    sig.set(tone, sr);
    const out = noiseGate(sig, sr, -48);
    const rmsQuiet = Math.sqrt(out.slice(2000, sr - 2000).reduce((s, v) => s + v * v, 0) / (sr - 4000));
    const rmsLoud = Math.sqrt(out.slice(sr + 4000, sr * 2 - 2000).reduce((s, v) => s + v * v, 0) / (sr - 6000));
    expect(rmsQuiet).toBeLessThan(0.0003);
    expect(rmsLoud).toBeGreaterThan(0.15);
  });
});

describe('deEss', () => {
  it('reduces sibilant band more than low band', () => {
    const sr = 44100;
    const low = sine(300, 0.5, sr, 0.3);
    const sib = sine(7000, 0.5, sr, 0.3);
    const mixed = new Float32Array(low.length);
    for (let i = 0; i < low.length; i++) mixed[i] = low[i] + sib[i];
    const out = deEss(mixed, sr, 0.8);
    // энергия на 7 кГц должна упасть заметнее, чем на 300 Гц
    const energyAt = (x: Float32Array, f: number) => {
      let re = 0, im = 0;
      for (let i = 0; i < x.length; i++) {
        re += x[i] * Math.cos((2 * Math.PI * f * i) / sr);
        im += x[i] * Math.sin((2 * Math.PI * f * i) / sr);
      }
      return Math.sqrt(re * re + im * im) / x.length;
    };
    const sibBefore = energyAt(mixed, 7000);
    const sibAfter = energyAt(out, 7000);
    const lowBefore = energyAt(mixed, 300);
    const lowAfter = energyAt(out, 300);
    expect(sibAfter / sibBefore).toBeLessThan(0.75);
    expect(lowAfter / lowBefore).toBeGreaterThan(0.9);
  });
});

describe('pitchCorrect', () => {
  it('moves a detuned note toward the nearest scale tone', () => {
    const sr = 16000;
    // 455 Гц — на ~58 центов выше A4 (440). В A minor должна тянуться к A (440).
    const detuned = sine(455, 1.2, sr, 0.4);
    const out = pitchCorrect(detuned, sr, { tonic: 9, mode: 'minor' }, 1);
    const frames = trackPitch(out, { sampleRate: sr });
    const voiced = frames.filter((f) => f.freq > 0 && f.time > 0.3 && f.time < 1.0);
    expect(voiced.length).toBeGreaterThan(10);
    const med = voiced.map((f) => f.freq).sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
    // должно приблизиться к 440 (было 455)
    expect(Math.abs(med - 440)).toBeLessThan(8);
  });
});

describe('wav encode/decode roundtrip', () => {
  it('16-bit preserves signal within quantization error', () => {
    const sr = 44100;
    const ch = sine(440, 0.1, sr, 0.5);
    const encoded = encodeWav({ channels: [ch, ch], sampleRate: sr }, 16);
    const decoded = decodeWav(encoded);
    expect(decoded.sampleRate).toBe(sr);
    expect(decoded.channels.length).toBe(2);
    expect(decoded.channels[0].length).toBe(ch.length);
    let maxErr = 0;
    for (let i = 0; i < ch.length; i++) maxErr = Math.max(maxErr, Math.abs(decoded.channels[0][i] - ch[i]));
    expect(maxErr).toBeLessThan(1.6 / 32768); // шаг квантования 16 бит + округление
  });

  it('24-bit roundtrip', () => {
    const sr = 48000;
    const ch = sine(1000, 0.05, sr, 0.8);
    const decoded = decodeWav(encodeWav({ channels: [ch], sampleRate: sr }, 24));
    let maxErr = 0;
    for (let i = 0; i < ch.length; i++) maxErr = Math.max(maxErr, Math.abs(decoded.channels[0][i] - ch[i]));
    expect(maxErr).toBeLessThan(1 / 4000000);
  });
});

describe('mp3 encoding', () => {
  it('produces a valid-looking mp3 stream', () => {
    const sr = 44100;
    const ch = sine(440, 0.3, sr, 0.5);
    const mp3 = encodeMp3({ channels: [ch, ch], sampleRate: sr }, 192);
    expect(mp3.length).toBeGreaterThan(1000);
    // MP3 frame sync: 0xFF Ex
    expect(mp3[0]).toBe(0xff);
    expect(mp3[1] & 0xe0).toBe(0xe0);
  });
});
