/**
 * Ramz QR — Cloudflare Worker
 * API for the QR manager + the dynamic redirect that keeps printed codes alive.
 *
 * Storage: one KV namespace (binding QR_KV).
 *   user:<username>          { username, salt, hash, createdAt }
 *   sess:<token>             { username, exp }
 *   link:<username>:<code>   { code, name, url, icon, fg, bg, createdAt, updatedAt }
 *   code:<code>              { username }
 *   rl:<ip>                  { n, exp }
 *
 * Passwords never reach this Worker. The browser derives a 256-bit auth key with
 * PBKDF2-SHA256 (310k rounds, salt = lowercase username) and sends only that key.
 * Here it is hashed once more with a random per-user salt, so a KV dump does not
 * yield a usable key, and the whole login fits inside the free plan's CPU budget.
 */

const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const MAX_LINKS = 200;
const CODE_LEN = 7;
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,23}$/;
const CODE_RE = /^[0-9A-Za-z]{5,10}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const ICONS = new Set(['auto', 'whatsapp', 'telegram', 'youtube', 'instagram', 'facebook', 'x', 'tiktok', 'globe', 'none']);
const RESERVED = new Set(['api', 'app', 'login', 'register', 'dashboard', 'admin', 'assets', 'static', 'favicon.ico', 'robots.txt', 'index.html']);

const enc = new TextEncoder();

/* ---------- helpers ---------- */

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function corsHeaders(env, origin) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !(allowed.includes('*') || allowed.includes(origin))) {
    return { vary: 'Origin' };
  }
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

function randomHex(n) {
  return [...randomBytes(n)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) return null;
  const text = await request.text();
  if (text.length > 4096) return null;
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

function cleanName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().slice(0, 60);
}

function cleanUrl(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 2048) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.toString();
}

function makeCode() {
  const bytes = randomBytes(CODE_LEN);
  let out = '';
  for (let i = 0; i < CODE_LEN; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/* ---------- auth ---------- */

async function userKey(env, username) {
  return env.QR_KV.get(`user:${username}`, 'json');
}

async function createSession(env, username) {
  const token = bytesToB64(randomBytes(32)).replace(/[+/=]/g, '').slice(0, 43);
  await env.QR_KV.put(`sess:${token}`, JSON.stringify({ username, exp: Date.now() + SESSION_TTL * 1000 }), {
    expirationTtl: SESSION_TTL,
  });
  return token;
}

async function currentUser(request, env) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer ([A-Za-z0-9_-]{20,64})$/);
  if (!match) return null;
  const token = match[1];
  const session = await env.QR_KV.get(`sess:${token}`, 'json');
  if (!session || !session.username) return null;
  if (session.exp && session.exp < Date.now()) {
    await env.QR_KV.delete(`sess:${token}`);
    return null;
  }
  return { username: session.username, token };
}

async function rateLimit(env, request, limit = 30, windowSec = 900) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const key = `rl:${ip}`;
  const bucket = (await env.QR_KV.get(key, 'json')) || { n: 0, exp: Date.now() + windowSec * 1000 };
  if (bucket.exp < Date.now()) {
    bucket.n = 0;
    bucket.exp = Date.now() + windowSec * 1000;
  }
  bucket.n += 1;
  if (bucket.n > limit) return false;
  await env.QR_KV.put(key, JSON.stringify(bucket), { expirationTtl: windowSec });
  return true;
}

/* ---------- link records ---------- */

function publicLink(record) {
  return {
    code: record.code,
    name: record.name,
    url: record.url,
    icon: record.icon,
    fg: record.fg,
    bg: record.bg,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function styleFields(body, base = {}) {
  const style = {};
  if (typeof body.fg === 'string' && HEX_RE.test(body.fg)) style.fg = body.fg;
  if (typeof body.bg === 'string' && HEX_RE.test(body.bg)) style.bg = body.bg;
  if (typeof body.icon === 'string' && ICONS.has(body.icon)) style.icon = body.icon;
  return { ...base, ...style };
}

async function listLinks(env, username) {
  const out = [];
  let cursor;
  do {
    const page = await env.QR_KV.list({ prefix: `link:${username}:`, cursor });
    for (const key of page.keys) {
      const record = await env.QR_KV.get(key.name, 'json');
      if (record) out.push(publicLink(record));
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/* ---------- routes ---------- */

async function handleApi(request, env, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const route = `${method} ${path}`;

  if (route === 'GET /api/health') return json({ ok: true, service: 'ramz-qr', time: new Date().toISOString() });

  /* ----- register ----- */
  if (route === 'POST /api/register') {
    if (!(await rateLimit(env, request, 20))) return json({ error: 'rate_limited' }, 429);
    const body = await readJson(request);
    if (!body) return json({ error: 'bad_request' }, 400);
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const authKey = typeof body.authKey === 'string' ? body.authKey : '';
    if (!USERNAME_RE.test(username)) return json({ error: 'invalid_username' }, 400);
    if (authKey.length < 40 || authKey.length > 64 || !/^[A-Za-z0-9+/=_-]+$/.test(authKey)) {
      return json({ error: 'invalid_password' }, 400);
    }
    if (await userKey(env, username)) return json({ error: 'username_taken' }, 409);
    const salt = randomHex(16);
    const hash = await sha256Hex(`${salt}:${authKey}`);
    await env.QR_KV.put(`user:${username}`, JSON.stringify({ username, salt, hash, createdAt: new Date().toISOString() }));
    const token = await createSession(env, username);
    return json({ token, user: { username } }, 201);
  }

  /* ----- login ----- */
  if (route === 'POST /api/login') {
    if (!(await rateLimit(env, request, 30))) return json({ error: 'rate_limited' }, 429);
    const body = await readJson(request);
    if (!body) return json({ error: 'bad_request' }, 400);
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const authKey = typeof body.authKey === 'string' ? body.authKey : '';
    const user = USERNAME_RE.test(username) ? await userKey(env, username) : null;
    if (!user) {
      await sha256Hex(`missing:${authKey.slice(0, 16)}`);
      return json({ error: 'invalid_credentials' }, 401);
    }
    const hash = await sha256Hex(`${user.salt}:${authKey}`);
    if (!safeEqual(hash, user.hash)) return json({ error: 'invalid_credentials' }, 401);
    const token = await createSession(env, username);
    return json({ token, user: { username } });
  }

  /* ----- authenticated routes ----- */
  if (path.startsWith('/api/')) {
    const auth = await currentUser(request, env);
    if (!auth) return json({ error: 'unauthorized' }, 401);

    if (route === 'GET /api/me') return json({ user: { username: auth.username } });

    if (route === 'POST /api/logout') {
      await env.QR_KV.delete(`sess:${auth.token}`);
      return json({ ok: true });
    }

    if (route === 'POST /api/password') {
      const body = await readJson(request);
      if (!body) return json({ error: 'bad_request' }, 400);
      const user = await userKey(env, auth.username);
      const current = typeof body.currentAuthKey === 'string' ? body.currentAuthKey : '';
      const next = typeof body.newAuthKey === 'string' ? body.newAuthKey : '';
      if (!user) return json({ error: 'unauthorized' }, 401);
      if (!safeEqual(await sha256Hex(`${user.salt}:${current}`), user.hash)) return json({ error: 'invalid_credentials' }, 401);
      if (next.length < 40 || next.length > 64) return json({ error: 'invalid_password' }, 400);
      const salt = randomHex(16);
      await env.QR_KV.put(
        `user:${auth.username}`,
        JSON.stringify({ ...user, salt, hash: await sha256Hex(`${salt}:${next}`) }),
      );
      return json({ ok: true });
    }

    if (route === 'GET /api/links') return json({ links: await listLinks(env, auth.username) });

    if (route === 'POST /api/links') {
      const body = await readJson(request);
      if (!body) return json({ error: 'bad_request' }, 400);
      const target = cleanUrl(body.url);
      if (!target) return json({ error: 'invalid_url' }, 400);
      const existing = await listLinks(env, auth.username);
      if (existing.length >= MAX_LINKS) return json({ error: 'limit_reached' }, 409);
      let code = makeCode();
      for (let i = 0; i < 5 && (await env.QR_KV.get(`code:${code}`)); i++) code = makeCode();
      const now = new Date().toISOString();
      const record = styleFields(body, {
        code,
        name: cleanName(body.name) || target.replace(/^https?:\/\//, '').slice(0, 40),
        url: target,
        icon: 'auto',
        fg: '#0B3B2E',
        bg: '#FFFFFF',
        createdAt: now,
        updatedAt: now,
      });
      await env.QR_KV.put(`link:${auth.username}:${code}`, JSON.stringify(record));
      await env.QR_KV.put(`code:${code}`, JSON.stringify({ username: auth.username }));
      return json({ link: publicLink(record) }, 201);
    }

    const linkMatch = path.match(/^\/api\/links\/([0-9A-Za-z]{5,10})$/);
    if (linkMatch) {
      const code = linkMatch[1];
      const key = `link:${auth.username}:${code}`;
      const record = await env.QR_KV.get(key, 'json');
      if (!record) return json({ error: 'not_found' }, 404);

      if (method === 'PATCH') {
        const body = await readJson(request);
        if (!body) return json({ error: 'bad_request' }, 400);
        const next = { ...record };
        if (body.url !== undefined) {
          const target = cleanUrl(body.url);
          if (!target) return json({ error: 'invalid_url' }, 400);
          next.url = target;
        }
        if (body.name !== undefined) next.name = cleanName(body.name) || record.name;
        Object.assign(next, styleFields(body, { fg: record.fg, bg: record.bg, icon: record.icon }));
        next.updatedAt = new Date().toISOString();
        await env.QR_KV.put(key, JSON.stringify(next));
        return json({ link: publicLink(next) });
      }

      if (method === 'DELETE') {
        await env.QR_KV.delete(key);
        await env.QR_KV.delete(`code:${code}`);
        return json({ ok: true });
      }

      if (method === 'GET') return json({ link: publicLink(record) });
    }

    return json({ error: 'not_found' }, 404);
  }

  return json({ error: 'not_found' }, 404);
}

async function handleRedirect(request, env, url) {
  const code = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!CODE_RE.test(code) || RESERVED.has(code.toLowerCase())) return null;
  const pointer = await env.QR_KV.get(`code:${code}`, 'json');
  if (!pointer || !pointer.username) return new Response(notFoundPage(), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const record = await env.QR_KV.get(`link:${pointer.username}:${code}`, 'json');
  if (!record) return new Response(notFoundPage(), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  return new Response(null, {
    status: 302,
    headers: {
      location: record.url,
      // Never cached: an edited destination must take effect on the next scan.
      'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex',
    },
  });
}

function notFoundPage() {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>الرمز غير موجود</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#F6F7F6;color:#12211C;
display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}
div{max-width:420px}h1{font-size:22px;margin:0 0 10px}p{color:#6B7A74;line-height:1.8;margin:0}</style></head>
<body><div><h1>هذا الرمز غير موجود</h1><p>قد يكون الرمز قد حُذف أو أن الرابط غير صحيح.</p></div></body></html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin') || '';
    const cors = corsHeaders(env, origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === '/' || url.pathname === '') {
        if (env.SITE_URL) return Response.redirect(env.SITE_URL, 302);
        return json({ service: 'ramz-qr', status: 'ok' }, 200, cors);
      }
      if (url.pathname.startsWith('/api/')) {
        const response = await handleApi(request, env, url);
        const headers = new Headers(response.headers);
        for (const [k, v] of Object.entries(cors)) headers.set(k, v);
        return new Response(response.body, { status: response.status, headers });
      }
      const redirect = await handleRedirect(request, env, url);
      if (redirect) return redirect;
      return json({ error: 'not_found' }, 404, cors);
    } catch (error) {
      return json({ error: 'server_error' }, 500, cors);
    }
  },
};
