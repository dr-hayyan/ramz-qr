import * as si from 'simple-icons';
import fs from 'node:fs';
const map = { whatsapp:'siWhatsapp', telegram:'siTelegram', youtube:'siYoutube', instagram:'siInstagram', facebook:'siFacebook', x:'siX', tiktok:'siTiktok' };
const out = {};
for (const [k,v] of Object.entries(map)) {
  const ic = si[v];
  if (!ic) { console.error('missing', v); continue; }
  out[k] = { title: ic.title, hex: '#'+ic.hex, path: ic.path };
}
// globe drawn by hand on a 24x24 grid
out.globe = { title:'Globe', hex:'#0F6B4F', path:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2c1.7 0 3.2 3.6 3.2 8s-1.5 8-3.2 8-3.2-3.6-3.2-8S10.3 4 12 4Zm0 0C6.5 4 2 7.6 2 12h20c0-4.4-4.5-8-10-8Zm0 16c5.5 0 10-3.6 10-8H2c0 4.4 4.5 8 10 8Z' };
out.none = { title:'None', hex:'#0F6B4F', path:'' };
fs.writeFileSync('public/icons.js', 'window.RAMZ_ICONS = ' + JSON.stringify(out, null, 1) + ';\n');
console.log(Object.keys(out).join(','), fs.statSync('public/icons.js').size);
