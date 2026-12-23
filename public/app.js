/* Ramz QR — app */
(function () {
  const CFG = window.RAMZ_CONFIG || {};
  const API = String(CFG.apiBase || '').replace(/\/+$/, '');
  const I18N = window.RAMZ_I18N;
  const $ = (id) => document.getElementById(id);

  const S = {
    lang: localStorage.getItem('ramz.lang') || 'ar',
    token: localStorage.getItem('ramz.token') || '',
    user: null,
    links: [],
    editing: null,
    mode: 'login',
    busy: false,
    icon: 'auto',
    fg: '#0B3B2E',
    bg: '#FFFFFF',
  };

  const t = (key) => (I18N[S.lang] && I18N[S.lang][key]) || (I18N.ar[key] || key);

  const ICON_LABEL = {
    auto: 'iconAuto',
    whatsapp: 'iconWhatsapp',
    telegram: 'iconTelegram',
    youtube: 'iconYoutube',
    instagram: 'iconInstagram',
    facebook: 'iconFacebook',
    x: 'iconX',
    tiktok: 'iconTiktok',
    globe: 'iconGlobe',
    none: 'iconNone',
  };
  const ICON_ORDER = ['auto', 'whatsapp', 'telegram', 'youtube', 'instagram', 'facebook', 'x', 'tiktok', 'globe', 'none'];
  const PRESETS = [
    { fg: '#0B3B2E', bg: '#FFFFFF' },
    { fg: '#101010', bg: '#FFFFFF' },
    { fg: '#123B6D', bg: '#FFFFFF' },
    { fg: '#6B1D2A', bg: '#FBF6EE' },
  ];

  /* ---------- helpers ---------- */

  function shortUrl(code) {
    return `${String(CFG.shortBase || location.origin).replace(/\/+$/, '')}/${code}`;
  }

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function normalizeUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[^\s]+\.[^\s]{2,}/.test(raw)) return `https://${raw}`;
    return raw;
  }

  function validUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  async function deriveKey(username, password) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(`ramz:${username.toLowerCase()}`), iterations: 310000, hash: 'SHA-256' },
      base,
      256,
    );
    return btoa(String.fromCharCode(...new Uint8Array(bits)));
  }

  async function api(path, options = {}) {
    const headers = {};
    if (options.body) headers['content-type'] = 'application/json';
    if (S.token) headers.authorization = `Bearer ${S.token}`;
    let res;
    try {
      res = await fetch(API + path, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new Error('network');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = new Error((data && data.error) || 'server');
      error.status = res.status;
      error.code = data && data.error;
      throw error;
    }
    return data;
  }

  function errorText(error) {
    const map = {
      invalid_username: 'errUsername',
      invalid_password: 'errPassword',
      username_taken: 'errTaken',
      invalid_credentials: 'errCredentials',
      rate_limited: 'errRate',
      limit_reached: 'errLimit',
      invalid_url: 'errInvalidUrl',
      network: 'errNetwork',
    };
    return t(map[error.code] || map[error.message] || 'errNetwork');
  }

  /* ---------- language ---------- */

  function applyLang() {
    const dict = I18N[S.lang];
    document.documentElement.lang = S.lang;
    document.documentElement.dir = dict.dir;
    $('lang-toggle').textContent = S.lang === 'ar' ? 'EN' : 'ع';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPh);
    });
    $('auth-title').textContent = t(S.mode === 'register' ? 'registerTitle' : 'loginTitle');
    $('auth-submit').textContent = t(S.mode === 'register' ? 'signup' : 'login');
    $('app-sub').textContent = t('appSub');
    renderIcons();
    renderSwatches();
    if (S.user) renderLinks();
    document.title = S.lang === 'ar' ? 'رَمْز — رموز QR تدوم مدى الحياة' : 'Ramz — QR codes that last';
  }

  /* ---------- views ---------- */

  function showView(name) {
    ['home', 'auth', 'app'].forEach((view) => {
      $(`view-${view}`).hidden = view !== name;
    });
    $('nav-login').hidden = name !== 'home';
    $('nav-signup').hidden = name !== 'home';
    $('nav-logout').hidden = name !== 'app';
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function setBusy(busy, label) {
    S.busy = busy;
    const submit = $('auth-submit');
    submit.disabled = busy;
    submit.textContent = busy ? t('working') : t(S.mode === 'register' ? 'signup' : 'login');
    const save = $('qr-save');
    save.disabled = busy;
    if (busy && label) save.textContent = t('working');
  }

  /* ---------- hero ---------- */

  function drawHero() {
    const canvas = $('hero-qr');
    if (!canvas || !window.RamzQR) return;
    const size = Math.min(232, Math.round(window.innerWidth * 0.6));
    window.RamzQR.draw(canvas, 'https://t.me/ramz', { size, fg: '#0B3B2E', bg: '#FFFFFF', icon: 'telegram' });
  }

  /* ---------- auth ---------- */

  function setMode(mode) {
    S.mode = mode;
    $('tab-login').classList.toggle('active', mode === 'login');
    $('tab-register').classList.toggle('active', mode === 'register');
    $('confirm-row').hidden = mode !== 'register';
    $('password-hint').hidden = mode === 'register';
    $('auth-title').textContent = t(mode === 'register' ? 'registerTitle' : 'loginTitle');
    $('auth-submit').textContent = t(mode === 'register' ? 'signup' : 'login');
    $('auth-password').setAttribute('autocomplete', mode === 'register' ? 'new-password' : 'current-password');
    $('auth-error').hidden = true;
  }

  async function submitAuth(event) {
    event.preventDefault();
    if (S.busy) return;
    const username = $('auth-username').value.trim().toLowerCase();
    const password = $('auth-password').value;
    const confirm = $('auth-confirm').value;
    const errorEl = $('auth-error');
    const fail = (message) => {
      errorEl.textContent = message;
      errorEl.hidden = false;
    };
    errorEl.hidden = true;
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) return fail(t('errUsername'));
    if (password.length < 8) return fail(t('errPassword'));
    if (S.mode === 'register' && password !== confirm) return fail(t('errMismatch'));

    setBusy(true);
    try {
      const authKey = await deriveKey(username, password);
      const data = await api(S.mode === 'register' ? '/api/register' : '/api/login', {
        method: 'POST',
        body: { username, authKey },
      });
      S.token = data.token;
      S.user = data.user;
      localStorage.setItem('ramz.token', S.token);
      $('auth-form').reset();
      await enterApp();
      toast(t(S.mode === 'register' ? 'saved' : 'loginDone'));
    } catch (error) {
      fail(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function enterApp() {
    showView('app');
    $('nav-logout').hidden = false;
    await loadLinks();
    closeEditor();
  }

  async function logout() {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch {
      /* the token is cleared locally anyway */
    }
    S.token = '';
    S.user = null;
    S.links = [];
    localStorage.removeItem('ramz.token');
    $('links').innerHTML = '';
    showView('home');
    toast(t('loggedOut'));
  }

  /* ---------- links ---------- */

  async function loadLinks() {
    try {
      const data = await api('/api/links');
      S.links = data.links || [];
    } catch (error) {
      if (error.status === 401) {
        localStorage.removeItem('ramz.token');
        S.token = '';
        showView('home');
        return;
      }
      S.links = [];
    }
    renderLinks();
  }

  function renderLinks() {
    const wrap = $('links');
    wrap.innerHTML = '';
    $('empty').hidden = S.links.length > 0;
    S.links.forEach((link) => wrap.appendChild(linkCard(link)));
  }

  function linkCard(link) {
    const card = document.createElement('article');
    card.className = 'qr-card';
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    const canvas = document.createElement('canvas');
    thumb.appendChild(canvas);
    const info = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = link.name || link.code;
    const dest = document.createElement('p');
    dest.className = 'dest';
    dest.textContent = link.url;
    dest.title = link.url;
    const short = document.createElement('p');
    short.className = 'short';
    short.textContent = shortUrl(link.code);
    info.append(title, dest, short);

    const actions = document.createElement('div');
    actions.className = 'qr-actions';
    const mk = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn tiny ${cls || 'ghost'}`;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };
    actions.append(
      mk(t('edit'), '', () => openEditor(link)),
      mk(t('copy'), 'ghost', () => copyText(shortUrl(link.code))),
      mk(t('png'), 'ghost', () => downloadPng(link)),
      mk(t('svg'), 'ghost', () => downloadSvg(link)),
      mk(t('del'), 'danger', () => removeLink(link)),
    );
    card.append(thumb, info, actions);
    requestAnimationFrame(() => {
      window.RamzQR.draw(canvas, shortUrl(link.code), { size: 78, fg: link.fg, bg: link.bg, icon: link.icon, margin: 3 });
    });
    return card;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast(t('copied'));
  }

  function download(link, kind) {
    const url = shortUrl(link.code);
    const opts = { size: 1024, fg: link.fg, bg: link.bg, icon: link.icon, margin: 4 };
    const safe = (link.name || link.code).replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40) || link.code;
    let href;
    if (kind === 'svg') {
      const svg = window.RamzQR.svg(url, opts);
      href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    } else {
      const canvas = document.createElement('canvas');
      window.RamzQR.draw(canvas, url, opts);
      href = canvas.toDataURL('image/png');
    }
    const a = document.createElement('a');
    a.href = href;
    a.download = `${safe}-${link.code}.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (kind === 'svg') setTimeout(() => URL.revokeObjectURL(href), 4000);
  }

  const downloadPng = (link) => download(link, 'png');
  const downloadSvg = (link) => download(link, 'svg');

  async function removeLink(link) {
    if (!window.confirm(t('deleteConfirm'))) return;
    try {
      await api(`/api/links/${link.code}`, { method: 'DELETE' });
      S.links = S.links.filter((item) => item.code !== link.code);
      renderLinks();
      toast(t('deleted'));
    } catch (error) {
      toast(errorText(error));
    }
  }

  /* ---------- editor ---------- */

  function renderIcons() {
    const row = $('icon-row');
    if (!row) return;
    row.innerHTML = '';
    ICON_ORDER.forEach((key) => {
      const icon = window.RAMZ_ICONS[key] || {};
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `icon-chip${S.icon === key ? ' active' : ''}`;
      chip.setAttribute('aria-label', t(ICON_LABEL[key]));
      const label = document.createElement('span');
      label.textContent = t(ICON_LABEL[key]);
      if (icon.path) {
        chip.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${icon.path}"/></svg>`;
      } else {
        chip.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.5 9.5h13M5.5 14.5h13"/></svg>';
      }
      chip.append(label);
      chip.addEventListener('click', () => {
        S.icon = key;
        renderIcons();
        drawPreview();
      });
      row.appendChild(chip);
    });
  }

  function renderSwatches() {
    const wrap = $('swatches');
    if (!wrap) return;
    wrap.innerHTML = '';
    PRESETS.forEach((preset) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `swatch${S.fg === preset.fg && S.bg === preset.bg ? ' active' : ''}`;
      b.style.background = `linear-gradient(135deg, ${preset.fg} 0 50%, ${preset.bg} 50% 100%)`;
      b.setAttribute('aria-label', `${preset.fg} / ${preset.bg}`);
      b.addEventListener('click', () => {
        S.fg = preset.fg;
        S.bg = preset.bg;
        $('qr-fg').value = S.fg;
        $('qr-bg').value = S.bg;
        renderSwatches();
        drawPreview();
      });
      wrap.appendChild(b);
    });
  }

  function previewText() {
    if (S.editing) return shortUrl(S.editing.code);
    const url = normalizeUrl($('qr-url').value);
    return validUrl(url) ? url : 'https://example.com';
  }

  function drawPreview() {
    const canvas = $('qr-preview');
    if (!canvas || !window.RamzQR) return;
    const size = Math.min(230, Math.round(window.innerWidth * 0.62));
    window.RamzQR.draw(canvas, previewText(), { size, fg: S.fg, bg: S.bg, icon: S.icon });
    $('preview-hint').textContent = S.editing ? shortUrl(S.editing.code) : t('previewHint');
  }

  function openEditor(link) {
    S.editing = link || null;
    S.icon = link ? link.icon : 'auto';
    S.fg = link ? link.fg : '#0B3B2E';
    S.bg = link ? link.bg : '#FFFFFF';
    $('editor-title').textContent = t(link ? 'editQrTitle' : 'newQrTitle');
    $('qr-save').textContent = t(link ? 'saveChanges' : 'save');
    $('qr-name').value = link ? link.name : '';
    $('qr-url').value = link ? link.url : '';
    $('qr-fg').value = S.fg;
    $('qr-bg').value = S.bg;
    $('qr-error').hidden = true;
    $('editor').hidden = false;
    renderIcons();
    renderSwatches();
    drawPreview();
    $('editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!link) setTimeout(() => $('qr-url').focus({ preventScroll: true }), 320);
  }

  function closeEditor() {
    S.editing = null;
    $('editor').hidden = true;
    $('qr-form').reset();
    $('qr-error').hidden = true;
  }

  async function submitQr(event) {
    event.preventDefault();
    if (S.busy) return;
    const url = normalizeUrl($('qr-url').value);
    const errorEl = $('qr-error');
    if (!validUrl(url)) {
      errorEl.textContent = t('errInvalidUrl');
      errorEl.hidden = false;
      return;
    }
    errorEl.hidden = true;
    setBusy(true);
    $('qr-save').textContent = t('working');
    const body = { url, name: $('qr-name').value.trim(), icon: S.icon, fg: S.fg, bg: S.bg };
    try {
      if (S.editing) {
        const data = await api(`/api/links/${S.editing.code}`, { method: 'PATCH', body });
        S.links = S.links.map((item) => (item.code === data.link.code ? data.link : item));
        toast(t('updated'));
      } else {
        const data = await api('/api/links', { method: 'POST', body });
        S.links = [data.link, ...S.links];
        toast(t('saved'));
      }
      renderLinks();
      closeEditor();
    } catch (error) {
      errorEl.textContent = errorText(error);
      errorEl.hidden = false;
    } finally {
      setBusy(false);
      $('qr-save').textContent = t(S.editing ? 'saveChanges' : 'save');
    }
  }

  /* ---------- boot ---------- */

  function bind() {
    $('lang-toggle').addEventListener('click', () => {
      S.lang = S.lang === 'ar' ? 'en' : 'ar';
      localStorage.setItem('ramz.lang', S.lang);
      applyLang();
      drawHero();
      drawPreview();
    });
    $('brand').addEventListener('click', (event) => {
      event.preventDefault();
      showView(S.user ? 'app' : 'home');
    });
    $('nav-login').addEventListener('click', () => {
      setMode('login');
      showView('auth');
    });
    $('nav-signup').addEventListener('click', () => {
      setMode('register');
      showView('auth');
    });
    $('hero-login').addEventListener('click', () => {
      setMode('login');
      showView('auth');
    });
    $('hero-signup').addEventListener('click', () => {
      setMode('register');
      showView('auth');
    });
    $('nav-logout').addEventListener('click', logout);
    $('tab-login').addEventListener('click', () => setMode('login'));
    $('tab-register').addEventListener('click', () => setMode('register'));
    $('auth-form').addEventListener('submit', submitAuth);
    $('new-qr').addEventListener('click', () => openEditor(null));
    $('empty-cta').addEventListener('click', () => openEditor(null));
    $('qr-cancel').addEventListener('click', closeEditor);
    $('qr-form').addEventListener('submit', submitQr);
    $('qr-url').addEventListener('input', drawPreview);
    $('qr-name').addEventListener('input', () => {});
    $('qr-fg').addEventListener('input', (event) => {
      S.fg = event.target.value;
      renderSwatches();
      drawPreview();
    });
    $('qr-bg').addEventListener('input', (event) => {
      S.bg = event.target.value;
      renderSwatches();
      drawPreview();
    });
  }

  async function boot() {
    applyLang();
    setMode('login');
    drawHero();
    bind();
    if (S.token) {
      try {
        const data = await api('/api/me');
        S.user = data.user;
        await enterApp();
        return;
      } catch {
        S.token = '';
        localStorage.removeItem('ramz.token');
      }
    }
    if (CFG.demo && !/[?&]nologin=1/.test(location.search)) {
      try {
        const authKey = await deriveKey('demo', 'demo1234');
        const data = await api('/api/login', { method: 'POST', body: { username: 'demo', authKey } });
        S.token = data.token;
        S.user = data.user;
        await enterApp();
        return;
      } catch {
        /* demo account missing: stay on the landing page */
      }
    }
    showView('home');
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
