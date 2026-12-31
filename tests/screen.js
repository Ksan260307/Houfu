/* 画面を jsdom で動かし、本物のサーバー（Claude だけにせもの）につなぐ */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const Core = require('../web/core.js');
const { serve, alive, until, sleep } = require('./lib.js');
const WEB = path.join(__dirname, '..', 'web');

/** items を持たせてサーバーを立て、画面を1枚開く。clock.add で時計を進められる */
async function open(o = {}) {
  const s = o.server || await serve(o);
  if (o.items) s.app.store.save({ items: o.items }, s.app.store.rev);
  const errs = [], vc = new VirtualConsole().on('jsdomError', e => errs.push(e)).on('error', e => errs.push(e));
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'index.html'), 'utf8').replace(/<script.*<\/script>/g, ''), { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: s.base + '/' + (o.hash || '') });
  const w = dom.window, d = w.document;
  let off = o.shift || 0, flying = 0, down = false, lose = 0;
  if (o.agent) Object.defineProperty(w.navigator, 'userAgent', { value: o.agent });
  Object.assign(w, { __errs: errs, __off: () => off, scrollTo() {}, confirm: () => true });
  w.eval('(function(){var R=Date;function D(){var a=[].slice.call(arguments);return a.length?new (Function.prototype.bind.apply(R,[null].concat(a)))():new R(R.now()+__off())}D.prototype=R.prototype;D.UTC=R.UTC;D.parse=R.parse;D.now=function(){return R.now()+__off()};window.Date=D})()');
  w.fetch = async (u, x) => { if (down) throw new TypeError('fetch failed'); const change = x.method !== 'GET'; if (change) flying++; try { const r = await fetch(s.base + u, { method: x.method, headers: x.headers, body: x.body }); if (change && lose > 0) { lose--; throw new TypeError('fetch failed'); } return r; } finally { if (change) flying--; } };
  const opened = [];
  w.URL.createObjectURL = b => { opened.push(b); return 'blob:x'; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = function () { opened.push(this.download); };
  for (const f of ['core.js', 'local.js', 'parts.js', 'merge.js', 'link.js', 'app.js']) w.eval(fs.readFileSync(path.join(WEB, f), 'utf8').replace(/^var (Core|Local|Parts|Merge|Link|App) =/m, 'window.$1 ='));
  const a = {
    s, w, d, errs, opened, clock: { add(ms) { off += ms; } }, down(v) { down = v; },
    /** 次の n 回の保存は、PC には届くが返事が来ない */
    lose(n) { lose = n; },
    text: () => d.body.textContent, toast: () => d.getElementById('toast').textContent,
    find: t => [...d.querySelectorAll('button')].filter(b => !b.closest('[inert]') && ((b.getAttribute('aria-label') || '').includes(t) || b.textContent.includes(t))),
    click(t, i = 0) { const b = typeof t === 'string' ? a.find(t)[i] : t; if (!b) throw new Error('ボタンがない: ' + t + ' / ' + d.body.textContent.slice(0, 400)); if (b.disabled) throw new Error('押せない: ' + t); b.click(); return a; },
    type(e, v, i = 0) { e = typeof e === 'string' ? d.querySelectorAll(e)[i] : e; if (!e) throw new Error('入力欄がない'); e.value = v; e.dispatchEvent(new w.Event('input', { bubbles: true })); return a; },
    card(t) { const c = [...d.querySelectorAll('.card')].find(x => x.querySelector('h2').textContent === t); if (!c) throw new Error('部品がない: ' + t); return c; },
    cbtn(t, b) { const x = [...a.card(t).querySelectorAll('button')].find(e => (e.getAttribute('aria-label') || '').includes(b) || e.textContent.includes(b)); if (!x) throw new Error('ボタンがない: ' + t + ' / ' + b); x.click(); return a; },
    form(t, vals) { const f = [...a.card(t).querySelectorAll('input,textarea')]; vals.forEach((v, i) => a.type(f[i], v)); return a; },
    see: (t, ms) => until(() => a.text().includes(t), '「' + t + '」が出る。今は: ' + d.body.textContent.slice(0, 300), ms),
    /** 保存が終わるのを待って、PC に残った中身を返す */
    async saved() { for (let quiet = 0; quiet < 3; quiet = flying ? 0 : quiet + 1) await sleep(4); return JSON.parse(JSON.stringify(s.app.store.state)); },
    async data() { return (await a.saved()).items[0].data; },
    async close() { if (!alive.delete(a)) return; down = true; await a.saved(); w.close(); if (!o.server) await s.close(); }
  };
  alive.add(a);
  await until(() => d.getElementById('app').firstChild, '最初の画面');
  return a;
}
const TODAY = Core.ymd(new Date());
const day = n => Core.addDays(TODAY, n);
/** 設計図から、使い始めた状態の抱負を作る */
const item = (spec, id = 'i1', wish = '') => Core.newItem(Core.cleanSpec(spec, TODAY).spec, wish || spec.title, [], TODAY, id);
module.exports = { open, item, TODAY, day };
