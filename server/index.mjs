#!/usr/bin/env node
/**
 * AI-прокси для SongMaronn Create (опционально).
 *
 * Зачем: браузер не может безопасно обращаться к Replicate напрямую
 * (CORS + токен нельзя класть в клиентский код). Этот крошечный сервер
 * (без зависимостей, Node 18+) принимает запись и проксирует её в
 * meta/musicgen (model_version: stereo-melody-large) — модель с настоящим
 * melody conditioning по аудио.
 *
 * Запуск:
 *   1) Получите токен: https://replicate.com/account/api-tokens (сервис платный, ~$0.05/генерация)
 *   2) export REPLICATE_API_TOKEN=r8_...   (или создайте файл .env рядом)
 *   3) node server/index.mjs
 *   4) В приложении: Настройки → AI-генерация → http://localhost:8787
 */
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// простая загрузка .env (без зависимостей)
for (const envPath of [join(__dirname, '.env'), join(__dirname, '..', '.env')]) {
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

const TOKEN = process.env.REPLICATE_API_TOKEN || '';
const PORT = Number(process.env.AI_PROXY_PORT || 8787);
const MODEL_VERSION = '671ac645ce5e552cc63a54a2bbff63fcf798043055d2dac5fc9e36a837eedcfb'; // meta/musicgen

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res, code, data) {
  cors(res);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

/** Примитивный разбор multipart/form-data (одно поле-файл + текстовые поля). */
function parseMultipart(buffer, contentType) {
  const m = contentType.match(/boundary=(.+)$/);
  if (!m) throw new Error('No multipart boundary');
  const boundary = Buffer.from(`--${m[1]}`);
  const parts = [];
  let idx = buffer.indexOf(boundary);
  while (idx !== -1) {
    const next = buffer.indexOf(boundary, idx + boundary.length);
    if (next === -1) break;
    const chunk = buffer.subarray(idx + boundary.length + 2, next - 2); // \r\n
    const headerEnd = chunk.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const headers = chunk.subarray(0, headerEnd).toString();
      const body = chunk.subarray(headerEnd + 4);
      const nameM = headers.match(/name="([^"]+)"/);
      const fileM = headers.match(/filename="([^"]*)"/);
      if (nameM) parts.push({ name: nameM[1], isFile: !!fileM, body });
    }
    idx = next;
  }
  return parts;
}

async function replicateGenerate(audioBuffer, prompt, duration) {
  const dataUri = `data:audio/wav;base64,${audioBuffer.toString('base64')}`;
  const createRes = await fetch('https://api.replicate.com/v1/predictions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      version: MODEL_VERSION,
      input: {
        model_version: 'stereo-melody-large',
        prompt,
        input_audio: dataUri,
        duration,
        continuation: false,
        output_format: 'wav',
        normalization_strategy: 'loudness',
      },
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Replicate create failed: ${createRes.status} ${await createRes.text()}`);
  }
  let prediction = await createRes.json();
  const started = Date.now();
  while (['starting', 'processing'].includes(prediction.status)) {
    if (Date.now() - started > 5 * 60 * 1000) throw new Error('Replicate timeout (5 мин)');
    await new Promise((r) => setTimeout(r, 2500));
    const poll = await fetch(`https://api.replicate.com/v1/predictions/${prediction.id}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    prediction = await poll.json();
  }
  if (prediction.status !== 'succeeded' || !prediction.output) {
    throw new Error(`Replicate: ${prediction.status} ${prediction.error || ''}`);
  }
  const url = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output;
  const audioRes = await fetch(url);
  if (!audioRes.ok) throw new Error(`Audio download failed: ${audioRes.status}`);
  return Buffer.from(await audioRes.arrayBuffer());
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === '/api/health') {
    json(res, 200, { ok: true, hasToken: !!TOKEN, model: 'meta/musicgen stereo-melody-large' });
    return;
  }
  if (req.url === '/api/generate' && req.method === 'POST') {
    if (!TOKEN) {
      json(res, 500, { error: 'REPLICATE_API_TOKEN не задан. См. server/index.mjs и .env.example' });
      return;
    }
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (body.length > 25 * 1024 * 1024) throw new Error('Файл слишком большой (макс 25 МБ)');
      const parts = parseMultipart(body, req.headers['content-type'] || '');
      const audio = parts.find((p) => p.name === 'audio')?.body;
      const prompt = parts.find((p) => p.name === 'prompt')?.body.toString() || 'modern trap beat';
      const duration = Math.min(30, Math.max(8, Number(parts.find((p) => p.name === 'duration')?.body.toString() || 15)));
      if (!audio) throw new Error('Нет поля audio');
      console.log(`[ai-proxy] generate: ${Math.round(audio.length / 1024)} KB, ${duration}s, "${prompt.slice(0, 80)}"`);
      const result = await replicateGenerate(audio, prompt, duration);
      cors(res);
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      res.end(result);
    } catch (err) {
      console.error('[ai-proxy]', err);
      json(res, 502, { error: String(err.message || err) });
    }
    return;
  }
  json(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`AI-прокси запущен: http://localhost:${PORT}`);
  console.log(TOKEN ? 'Replicate токен найден.' : 'ВНИМАНИЕ: REPLICATE_API_TOKEN не задан — генерация не будет работать.');
});
