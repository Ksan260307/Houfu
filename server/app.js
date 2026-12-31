/* 画面を配り、記録を預かり、Claude への頼みを受けるサーバー。
   ふだんはこの PC（127.0.0.1）からしか開けない。「スマホで使う」か「アプリとつなぐ」を押した時だけ、家の Wi-Fi 側にも窓口を開き、
   合言葉を持つスマホだけを通す。スマホのアプリ（android）は、合言葉そのものは送らずに、持っていることだけを示す。 */
'use strict';
const http = require('node:http');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { Store, writeFile, readJson } = require('./store.js');
const { Claude, ClaudeError } = require('./claude.js');
const { Jobs } = require('./jobs.js');
const { drawing } = require('./qr.js');
const { version } = require('../package.json');

const WEB = path.join(__dirname, '..', 'web');
const FILES = {
  '/index.html': 'text/html; charset=utf-8', '/style.css': 'text/css; charset=utf-8', '/icon.svg': 'image/svg+xml',
  '/core.js': 'text/javascript; charset=utf-8', '/local.js': 'text/javascript; charset=utf-8', '/parts.js': 'text/javascript; charset=utf-8',
  '/merge.js': 'text/javascript; charset=utf-8', '/link.js': 'text/javascript; charset=utf-8', '/app.js': 'text/javascript; charset=utf-8'
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store'
};
const MAX_BODY = 8 * 1024 * 1024;
const COOKIE = 'houfu';
const TURN_LIFE = 60000, MAX_TURNS = 200, LOOK_AGAIN = 30000;

class HttpError extends Error { constructor(status, code, message, more) { super(message); Object.assign(this, { status, code, more }); } }

/** 家の Wi-Fi でのこの PC の番地。外へ出る時に使う口を選ぶ（何も送らない） */
function lanAddress() {
  const mine = Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map(a => a.address);
  return new Promise(done => {
    const s = dgram.createSocket('udp4'), end = a => { try { s.close(); } catch { /* もう閉じている */ } done(mine.includes(a) ? a : mine[0] || ''); };
    s.on('error', () => end(''));
    s.connect(53, '192.0.2.1', () => end(s.address().address));
  });
}

function createApp({ dir, claude = new Claude(), lan = lanAddress }) {
  const store = new Store(dir), jobs = new Jobs({ dir, claude, store });
  const settingsFile = path.join(dir, 'settings.json');
  const saved = readJson(settingsFile) || {};
  const phone = { on: saved.phone === true, key: typeof saved.key === 'string' && saved.key.length >= 20 ? saved.key : randomBytes(16).toString('base64url'), server: null, address: '', error: '' };
  const keep = () => writeFile(settingsFile, JSON.stringify({ phone: phone.on, key: phone.key }));
  const turns = new Map();                                           // アプリに渡した整理券 → 期限
  let port = 0, opening = null, watch = null;

  // ───────── だれからの頼みか ─────────
  function sameKey(given) {
    const a = Buffer.from(String(given || '')), b = Buffer.from(phone.key);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  function cookie(req) {
    const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(req.headers.cookie || '');
    return m ? m[1] : '';
  }
  /** よその Web ページから、このアプリを動かされないようにする */
  function guard(req, local) {
    const hosts = local ? ['127.0.0.1:' + port, 'localhost:' + port] : [phone.address + ':' + port], host = req.headers.host || '';
    if (!hosts.includes(host)) throw new HttpError(403, 'host', 'この番地からは開けません。');
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== 'http://' + host) throw new HttpError(403, 'origin', 'ほかのページからは使えません。');
  }

  // ───────── スマホのアプリ ─────────
  const seal = (...words) => createHmac('sha256', phone.key).update(words.join('\n')).digest('hex');
  const hash = data => createHash('sha256').update(data).digest('hex');
  /** 本物の PC だと示して、頼みごと1回分の整理券を渡す */
  function hello(ask) {
    if (!/^[0-9a-f]{32}$/.test(ask || '')) throw new HttpError(400, 'bad', '読めない頼みです。');
    for (const [t, end] of turns) if (end < Date.now() || turns.size >= MAX_TURNS) turns.delete(t);
    const turn = randomBytes(16).toString('hex');
    turns.set(turn, Date.now() + TURN_LIFE);
    return { app: 'houfu', turn, proof: seal('pc', ask, turn) };
  }
  /** 合言葉を持つアプリから、途中で書きかえられずに届いたか。整理券は1回で使い切る */
  function checkApp(given, data) {
    const [turn, mark] = String(given || '').split('.'), end = turns.get(turn), want = Buffer.from(seal('app', turn, hash(data))), got = Buffer.from(mark || '');
    turns.delete(turn);
    if (!(end >= Date.now()) || got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, 'key', 'PC とのつなぎが切れています。つなぎ直してください。');
    return turn;
  }
  /** state がなければ今の中身を渡すだけ。あれば、アプリが持っている版（rev）が今の版と同じ時だけ保存する */
  function fromApp(b) {
    const me = String(b.me || '').slice(0, 40), more = () => ({ got: store.took.get(me) || '', at: phone.server ? phone.address + ':' + port : '' });
    if (b.state === undefined) return [200, { ...changed(b.rev), ...more() }];
    if (!keepState(b, me)) return [409, { code: 'conflict', ...changed(), ...more() }];
    return [200, { rev: store.rev, ...more() }];
  }

  // ───────── スマホの窓口 ─────────
  /** Wi-Fi が変わって番地が変わった時や、あとから Wi-Fi につながった時も、開き直す */
  function keepPhone() {
    return opening ||= (async () => { if (phone.on && (!phone.server || phone.address !== await lan())) await openPhone(); })().finally(() => { opening = null; });
  }
  async function openPhone() {
    await closePhone();
    phone.address = await lan();
    if (!phone.address) { phone.error = '家の Wi-Fi（ネットワーク）につながっていないようです。'; return; }
    const s = http.createServer((q, r) => handle(q, r, false));
    phone.error = await new Promise(done => { s.once('error', e => done('スマホの窓口を開けませんでした（' + e.code + '）。')); s.listen(port, phone.address, () => done('')); });
    if (!phone.error) phone.server = s;
  }
  function closePhone() {
    const s = phone.server;
    phone.server = null;
    return s ? new Promise(done => { s.close(() => done()); s.closeAllConnections(); }) : Promise.resolve();
  }
  async function phoneView() {
    await keepPhone();
    if (!phone.on || !phone.server) return { on: phone.on, error: phone.on ? phone.error : '' };
    const url = 'http://' + phone.address + ':' + port + '/';
    return { on: true, url, qr: drawing(url + '#k=' + phone.key) };
  }

  // ───────── 頼みごと ─────────
  const changed = rev => ({ rev: store.rev, state: rev === store.rev ? undefined : store.state });
  const sync = rev => ({ ...changed(rev), job: jobs.view() });
  function keepState(b, by) {
    try { if (!store.save(b.state, b.rev, by, String(b.no || '').slice(0, 40))) return false; } catch (e) { throw e.code ? e : new HttpError(400, 'bad', '保存できない形のデータです。'); }
    store.notice = '';
    return true;
  }
  const API = {
    'GET /api/start': (_b, _q, local) => ({ version, local, notice: store.notice, ...sync() }),
    'GET /api/sync': (_b, q) => sync(q.get('rev')),
    'PUT /api/state': b => {
      const by = String(b.by || '').slice(0, 40);
      if (!keepState(b, by)) throw new HttpError(409, 'conflict', 'ほかの画面で先に変わっていました。', { ...sync(), got: store.took.get(by) || '' });
      return { rev: store.rev };
    },
    'GET /api/claude': (_b, q) => claude.status(q.get('fresh') === '1'),
    'POST /api/claude/login': async (_b, _q, local) => {
      if (!local) throw new HttpError(403, 'pc', 'ログインは PC の画面で行ってください。');
      return { opened: await claude.login() };
    },
    'POST /api/job': async b => {
      const s = await claude.status();
      if (!s.found) throw new ClaudeError('missing', 'この PC に Claude Code が見つかりません。');
      if (!s.loggedIn) throw new ClaudeError('login', 'Claude にログインしていません。');
      jobs.start(b);
      return { job: jobs.view() };
    },
    'DELETE /api/job': (_b, q) => { jobs.clear(q.get('id')); return { job: jobs.view() }; },
    /** スマホのアプリに渡す、合言葉と番地。この頼みは PC の画面か、もう合言葉を持っているスマホからしか届かない */
    'POST /api/pair': async (_b, _q, local) => {
      if (local && !phone.on) { phone.on = true; keep(); }
      const { error } = await phoneView();
      return { key: phone.key, at: phone.server ? phone.address + ':' + port : '', error };
    },
    'GET /api/phone': (_b, _q, local) => { onlyPc(local); return phoneView(); },
    'POST /api/phone': async (b, _q, local) => {
      onlyPc(local);
      if (b.renew) phone.key = randomBytes(16).toString('base64url');
      if (typeof b.on === 'boolean') { phone.on = b.on; if (!b.on) await closePhone(); }
      keep();
      return phoneView();
    }
  };
  function onlyPc(local) { if (!local) throw new HttpError(403, 'pc', 'PC の画面で行ってください。'); }

  async function bytes(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'type', 'JSON で送ってください。');
    const parts = [];
    let size = 0;
    for await (const d of req) { size += d.length; if (size > MAX_BODY) throw new HttpError(413, 'big', 'データが大きすぎます。'); parts.push(d); }
    return Buffer.concat(parts);
  }
  function parse(data) {
    try { const o = JSON.parse(data.toString('utf8')); if (o && typeof o === 'object') return o; } catch { /* 下へ */ }
    throw new HttpError(400, 'bad', '読めない頼みです。');
  }
  const body = async req => parse(await bytes(req));
  async function handle(req, res, local) {
    const send = (status, value, more) => { const t = JSON.stringify(value); res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...more }); res.end(req.method === 'HEAD' ? '' : t); };
    try {
      guard(req, local);
      const url = new URL(req.url, 'http://x'), name = url.pathname === '/' ? '/index.html' : url.pathname;
      if (Object.hasOwn(FILES, name)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method', '使えない頼み方です。');
        const data = await fs.promises.readFile(path.join(WEB, name));
        res.writeHead(200, { ...HEADERS, 'Content-Type': FILES[name] });
        return res.end(req.method === 'HEAD' ? '' : data);
      }
      const key = req.method + ' ' + url.pathname;
      if (key === 'POST /api/enter') {                               // スマホが QR コードの合言葉を渡して、通行証（Cookie）を受け取る
        if (!sameKey((await body(req)).key)) throw new HttpError(401, 'key', '合言葉が違います。PC の画面の QR コードを読み取り直してください。');
        return send(200, { ok: true }, { 'Set-Cookie': COOKIE + '=' + phone.key + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict' });
      }
      if (key === 'GET /api/hello') return send(200, hello(url.searchParams.get('ask')));
      if (key === 'POST /api/app') {
        const data = await bytes(req), turn = checkApp(req.headers['x-houfu-app'], data), [status, value] = fromApp(parse(data));
        return send(status, value, { 'X-Houfu-Proof': seal('answer', turn, hash(JSON.stringify(value))) });
      }
      if (!Object.hasOwn(API, key)) throw new HttpError(404, 'none', '見つかりません。');
      if (!local && !sameKey(cookie(req))) throw new HttpError(401, 'key', 'PC の「スマホで使う」に出る QR コードを読み取ってください。');
      const b = req.method === 'GET' || req.method === 'DELETE' ? null : await body(req);
      send(200, await API[key](b, url.searchParams, local));
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpError) return send(e.status, { code: e.code, message: e.message, ...e.more });
      if (e instanceof ClaudeError) return send(409, { code: e.code, message: e.message });
      console.error(e);
      send(500, { code: 'error', message: e.code === 'ENOSPC' ? 'PC の空き容量が足りず、保存できませんでした。' : 'PC 側でうまくいきませんでした。もう一度ためしてください。' });
    }
  }

  const server = http.createServer((q, r) => handle(q, r, true));
  return {
    store, jobs, phone,
    async listen(want) {
      await new Promise((ok, no) => { server.once('error', no); server.listen(want, '127.0.0.1', ok); });
      port = server.address().port;
      await keepPhone();
      watch = setInterval(() => keepPhone().catch(e => console.error(e)), LOOK_AGAIN).unref();
      return port;
    },
    async close() {
      clearInterval(watch);
      await jobs.close();
      await opening;
      await closePhone();
      await new Promise(done => { server.close(() => done()); server.closeAllConnections(); });
    }
  };
}

module.exports = { createApp, lanAddress };
