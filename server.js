// Tiny HTTP wrapper around llm.js. No dependencies. Node 22 or newer.
//   GET  /            small test page
//   GET  /health      { ok, provider, model }
//   POST /api/chat    { messages: [{role, content}] | prompt, stream?: true }  + Authorization: Bearer <ACCESS_TOKEN>
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chat, stream, info } from './llm.js';

const PORT = Number(process.env.PORT || 8000);
const MAX_BODY = 64 * 1024;
const hits = new Map(); // ip -> [timestamps], in memory, one instance only

function tokenOk(req) {
  const want = process.env.ACCESS_TOKEN || '';
  if (!want) return false; // no token set: the API stays closed, so nobody can spend your money
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > Number(process.env.RATE_LIMIT_PER_MINUTE || 20);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function cleanMessages(body) {
  let msgs = body.messages;
  if (!msgs && typeof body.prompt === 'string') msgs = [{ role: 'user', content: body.prompt }];
  if (!Array.isArray(msgs) || !msgs.length || msgs.length > 20) throw Object.assign(new Error('Send "prompt" or 1 to 20 "messages"'), { status: 400 });
  return msgs.map((m) => {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content || m.content.length > 8000) {
      throw Object.assign(new Error('Each message needs role user or assistant and content up to 8000 characters'), { status: 400 });
    }
    return { role: m.role, content: m.content };
  });
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, ...info() });
    if (req.method === 'GET' && url.pathname === '/') {
      const html = await readFile(fileURLToPath(new URL('./public/index.html', import.meta.url)));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      if (!tokenOk(req)) return send(res, 401, { error: 'Missing or wrong access token. Set ACCESS_TOKEN and send it as Authorization: Bearer <token>.' });
      // Last hop: the address the platform proxy saw. The first value can be typed in by the caller.
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim().replace(/^([^:]+):\d+$/, '$1');
      if (limited(ip)) return send(res, 429, { error: 'Too many requests. Try again in a minute.' });
      const body = JSON.parse((await readBody(req)) || '{}');
      const messages = cleanMessages(body);
      if (body.stream && stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
        try {
          for await (const part of stream(messages, body)) res.write(`data: ${JSON.stringify(part)}\n\n`);
        } catch (e) {
          res.write(`data: ${JSON.stringify({ error: e.message })}\n\n`);
        }
        return res.end();
      }
      return send(res, 200, await chat(messages, body));
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    const status = e.upstream ? 502 : e instanceof SyntaxError ? 400 : e.status && e.status < 500 ? e.status : 500;
    if (status >= 500) console.error('chat_error', e.message);
    if (!res.headersSent) send(res, status, { error: status >= 500 ? 'The model call failed. See the server logs.' : (e instanceof SyntaxError ? 'Body is not valid JSON' : e.message) });
    else res.end();
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`Listening on ${PORT}. Model: ${JSON.stringify(info())}. API ${process.env.ACCESS_TOKEN ? 'open with token' : 'CLOSED: set ACCESS_TOKEN'}`));
}
