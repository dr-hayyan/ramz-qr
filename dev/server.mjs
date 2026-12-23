/**
 * Local dev server: serves public/ and runs the real Worker code against an
 * in-memory KV. Same behaviour as production, including the redirect.
 *
 *   node dev/server.mjs      -> http://localhost:8787
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8787);
const API_BASE = process.env.API_BASE || ''; // set on the static-only instance
const STATIC_ONLY = !!API_BASE;

class MemoryKV {
  constructor() {
    this.map = new Map();
  }
  alive(entry) {
    return entry && (!entry.exp || entry.exp > Date.now());
  }
  async get(key, type) {
    const entry = this.map.get(key);
    if (!this.alive(entry)) {
      this.map.delete(key);
      return null;
    }
    return type === 'json' ? JSON.parse(entry.value) : entry.value;
  }
  async put(key, value, options = {}) {
    const exp = options.expirationTtl ? Date.now() + options.expirationTtl * 1000 : 0;
    this.map.set(key, { value, exp });
  }
  async delete(key) {
    this.map.delete(key);
  }
  async list({ prefix = '' } = {}) {
    const keys = [...this.map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name }));
    return { keys, list_complete: true };
  }
}

const env = { QR_KV: new MemoryKV(), ALLOWED_ORIGINS: '*', SITE_URL: '' };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

async function seed() {
  const enc = new TextEncoder();
  const derive = async (username, password) => {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(`ramz:${username}`), iterations: 310000, hash: 'SHA-256' },
      base,
      256,
    );
    return Buffer.from(bits).toString('base64');
  };
  const call = async (method, pathname, body, token) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await worker.fetch(
      new Request(`http://localhost:${PORT}${pathname}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const authKey = await derive('demo', 'demo1234');
  const reg = await call('POST', '/api/register', { username: 'demo', authKey });
  if (reg.status !== 201) return;
  const token = reg.data.token;
  const links = [
    { name: 'قناة التليجرام', url: 'https://t.me/ramz_channel', icon: 'telegram', fg: '#123B6D', bg: '#FFFFFF' },
    { name: 'واتساب الدروس', url: 'https://wa.me/201145189549', icon: 'whatsapp', fg: '#0B3B2E', bg: '#FFFFFF' },
    { name: 'قائمة التشغيل', url: 'https://www.youtube.com/playlist?list=PLramz', icon: 'youtube', fg: '#6B1D2A', bg: '#FBF6EE' },
  ];
  for (const link of links) await call('POST', '/api/links', link, token);
  console.log('seeded demo account: demo / demo1234');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/config.js') {
    res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' });
    res.end(
      `window.RAMZ_CONFIG = { apiBase: ${JSON.stringify(API_BASE)}, shortBase: ${JSON.stringify(API_BASE || '')} || location.origin, demo: true };\n`,
    );
    return;
  }

  if (!STATIC_ONLY && (url.pathname.startsWith('/api/') || /^\/[0-9A-Za-z]{5,10}$/.test(url.pathname))) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
    const request = new Request(`http://localhost:${PORT}${url.pathname}${url.search}`, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const response = await worker.fetch(request, env);
    const out = {};
    response.headers.forEach((value, key) => {
      if (!['content-encoding', 'transfer-encoding', 'connection'].includes(key)) out[key] = value;
    });
    res.writeHead(response.status, out);
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  let filePath = path.join(PUBLIC, decodeURIComponent(url.pathname));
  if (url.pathname === '/' || url.pathname === '') filePath = path.join(PUBLIC, 'index.html');
  if (!filePath.startsWith(PUBLIC) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'content-type': MIME['.html'] });
    res.end('<h1>404</h1>');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  fs.createReadStream(filePath).pipe(res);
});

await seed();
server.listen(PORT, () => console.log(`ramz dev server on http://localhost:${PORT}`));
