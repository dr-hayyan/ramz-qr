/* Ramz QR — renderer
 * Builds the QR matrix with qrcode-generator, then draws it ourselves so the
 * colours, rounded modules and the centre logo are fully under our control.
 */
(function () {
  const ICONS = window.RAMZ_ICONS || {};

  const DEFAULTS = { fg: '#0B3B2E', bg: '#FFFFFF', icon: 'auto', margin: 4 };

  function pickIcon(url, choice) {
    if (choice && choice !== 'auto') return choice;
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = String(url || '').toLowerCase();
    }
    if (/wa\.me|whatsapp/.test(host)) return 'whatsapp';
    if (/t\.me|telegram/.test(host)) return 'telegram';
    if (/youtu\.?be|youtube/.test(host)) return 'youtube';
    if (/instagram/.test(host)) return 'instagram';
    if (/facebook|fb\.me|fb\.com/.test(host)) return 'facebook';
    if (/(^|\.)x\.com|twitter/.test(host)) return 'x';
    if (/tiktok/.test(host)) return 'tiktok';
    return 'globe';
  }

  function matrix(text) {
    const qr = window.qrcode(0, 'H');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const cells = [];
    for (let r = 0; r < n; r++) {
      const row = [];
      for (let c = 0; c < n; c++) row.push(qr.isDark(r, c));
      cells.push(row);
    }
    return cells;
  }

  function finders(n) {
    return [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ];
  }

  function inFinder(r, c, n) {
    return finders(n).some(([fr, fc]) => r >= fr && r < fr + 7 && c >= fc && c < fc + 7);
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function draw(canvas, text, options) {
    const opts = { ...DEFAULTS, ...(options || {}) };
    const cells = matrix(text);
    const n = cells.length;
    const margin = opts.margin;
    const total = n + margin * 2;

    // Render so that every module lands on a whole number of device pixels:
    // fractional module edges are what make a code fuzzy for scanners.
    const cssSize = opts.size || canvas.clientWidth || 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const target = Math.round(cssSize * dpr);
    const px = Math.max(total, Math.round(target / total) * total);
    canvas.width = px;
    canvas.height = px;
    canvas.style.width = px / dpr + 'px';
    canvas.style.height = px / dpr + 'px';

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, px, px);

    const unit = px / total;
    const offset = margin * unit;

    // Rounded modules look better, but below ~6px per module the rounding turns
    // into grey fuzz, so small renders fall back to exact squares.
    // Modules are drawn edge to edge: any gap between them would read as
    // false light pixels along a scan line. Rounding only trims the corners.
    const radius = unit >= 6 ? unit * 0.3 : 0;
    const inset = 0;
    const side = unit;
    ctx.fillStyle = opts.fg;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!cells[r][c] || inFinder(r, c, n)) continue;
        const x = offset + c * unit + inset;
        const y = offset + r * unit + inset;
        if (radius) {
          roundRectPath(ctx, x, y, side, side, radius);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, side, side);
        }
      }
    }

    // Finder eyes: exact 7x7 ring with a 3x3 core. Kept square on purpose so
    // scanners read the 1:1:3:1:1 pattern cleanly.
    for (const [fr, fc] of finders(n)) {
      const x = offset + fc * unit;
      const y = offset + fr * unit;
      ctx.fillStyle = opts.fg;
      ctx.fillRect(x, y, unit * 7, unit);
      ctx.fillRect(x, y + unit * 6, unit * 7, unit);
      ctx.fillRect(x, y, unit, unit * 7);
      ctx.fillRect(x + unit * 6, y, unit, unit * 7);
      ctx.fillRect(x + unit * 2, y + unit * 2, unit * 3, unit * 3);
    }

    // Centre logo plate.
    const iconKey = pickIcon(text, opts.icon);
    const icon = ICONS[iconKey];
    if (icon && icon.path) {
      const plate = px * 0.235;
      const cx = px / 2;
      const cy = px / 2;
      const pad = px * 0.014;
      ctx.save();
      ctx.shadowColor = 'rgba(15,31,26,0.16)';
      ctx.shadowBlur = px * 0.02;
      ctx.fillStyle = opts.bg;
      roundRectPath(ctx, cx - plate / 2 - pad, cy - plate / 2 - pad, plate + pad * 2, plate + pad * 2, plate * 0.28);
      ctx.fill();
      ctx.restore();
      const glyph = plate * 0.66;
      const scale = glyph / 24;
      ctx.save();
      ctx.translate(cx - glyph / 2, cy - glyph / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = iconKey === 'globe' || iconKey === 'none' ? opts.fg : icon.hex;
      ctx.fill(new Path2D(icon.path));
      ctx.restore();
    }
    return canvas;
  }

  function svg(text, options) {
    const opts = { ...DEFAULTS, ...(options || {}) };
    const cells = matrix(text);
    const n = cells.length;
    const margin = opts.margin;
    const total = n + margin * 2;
    const unit = 8;
    const size = total * unit;
    const parts = [];
    parts.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="geometricPrecision">`,
    );
    parts.push(`<rect width="${size}" height="${size}" fill="${opts.bg}"/>`);
    const offset = margin * unit;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!cells[r][c] || inFinder(r, c, n)) continue;
        const x = offset + c * unit + unit * 0.04;
        const y = offset + r * unit + unit * 0.04;
        parts.push(
          `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(unit * 0.92).toFixed(2)}" height="${(unit * 0.92).toFixed(2)}" rx="${(unit * 0.26).toFixed(2)}" fill="${opts.fg}"/>`,
        );
      }
    }
    for (const [fr, fc] of finders(n)) {
      const x = offset + fc * unit;
      const y = offset + fr * unit;
      const s = unit * 7;
      parts.push(
        `<path fill="${opts.fg}" d="M${x} ${y}h${s}v${unit}h-${s}zM${x} ${y + s - unit}h${s}v${unit}h-${s}zM${x} ${y}v${s}h${unit}v-${s}zM${x + s - unit} ${y}v${s}h${unit}v-${s}zM${x + unit * 2} ${y + unit * 2}h${unit * 3}v${unit * 3}h-${unit * 3}z"/>`,
      );
    }
    const iconKey = pickIcon(text, opts.icon);
    const icon = ICONS[iconKey];
    if (icon && icon.path) {
      const plate = size * 0.235;
      const pad = size * 0.014;
      const cx = size / 2;
      const cy = size / 2;
      parts.push(
        `<rect x="${(cx - plate / 2 - pad).toFixed(2)}" y="${(cy - plate / 2 - pad).toFixed(2)}" width="${(plate + pad * 2).toFixed(2)}" height="${(plate + pad * 2).toFixed(2)}" rx="${(plate * 0.28).toFixed(2)}" fill="${opts.bg}"/>`,
      );
      const glyph = plate * 0.66;
      const scale = glyph / 24;
      const color = iconKey === 'globe' || iconKey === 'none' ? opts.fg : icon.hex;
      parts.push(
        `<path d="${icon.path}" fill="${color}" transform="translate(${(cx - glyph / 2).toFixed(2)},${(cy - glyph / 2).toFixed(2)}) scale(${scale.toFixed(4)})"/>`,
      );
    }
    parts.push('</svg>');
    return parts.join('');
  }

  window.RamzQR = { draw, svg, pickIcon, DEFAULTS };
})();
