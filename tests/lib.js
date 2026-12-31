'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeError } = require('../server/claude.js');
const { createApp } = require('../server/app.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  for (const end = Date.now() + ms; ;) {
    let v; try { v = await fn(); } catch (e) { if (Date.now() > end) throw e; }
    if (v) return v;
    if (Date.now() > end) throw new Error('時間切れ: ' + what);
    await sleep(25);
  }
}
const cards = n => Array.from({ length: n }, (_, i) => ({ f: 'Phrase ' + i, b: '言い回し' + i }));
const good = () => ({
  title: '駅前で道案内できる私', emoji: '🗺️', color: 'ai', message: 'まず一言返せれば十分です。', deadline: '', first: '「Go straight.」を3回声に出す', small: ['カードを3枚だけ', '1文だけ'],
  parts: [
    { id: 'phrases', type: 'cards', title: '道案内フレーズ', why: '先に言い回しを覚えるため', w: 'full', cfg: { daily: 8, feeds: 'days', cards: cards(12) } },
    { id: 'helped', type: 'counter', title: '実際に案内', why: '本番の数', w: 'half', cfg: { goal: 5, per: 'all', unit: '人', step: 1 } },
    { id: 'speak', type: 'timer', title: '声に出す', why: '毎日話すため', w: 'half', cfg: { minutes: 15, what: '音読', feeds: 'days' } },
    { id: 'days', type: 'calendar', title: '話した日', why: '続けるため', w: 'full', cfg: { week: 5, label: '話した' } }
  ]
});
/** server/claude.js の代わり。replies を順に返す: { spec, slow（少しずつ書く間隔）} か { fail: 失敗の種類 } か { hang: true } */
class FakeClaude {
  constructor(replies, state) { Object.assign(this, { replies: [...replies], state: { found: true, loggedIn: true, plan: 'Pro', billed: false, ...state }, asked: [], logins: 0 }); }
  async status() { return { ...this.state }; }
  async login() { this.logins++; return true; }
  async design({ system, prompt, schema, onText, signal }) {
    this.asked.push({ system, prompt, schema });
    const r = this.replies.shift() || { fail: 'broken' }, stop = () => { if (signal.aborted) throw new ClaudeError('cancelled', 'やめました。'); };
    if (r.hang) await new Promise(done => signal.addEventListener('abort', done));
    stop();
    if (r.fail) throw new ClaudeError(r.fail, 'にせの失敗：' + r.fail);
    const text = JSON.stringify(r.spec);
    for (let i = 1; onText && r.slow && i <= 8; i++) { await sleep(r.slow); stop(); onText(text.slice(0, Math.ceil(text.length * i / 8))); }
    return r.spec;
  }
}
/** 途中で失敗したテストが開けたままにしたものを閉じる。残っていると、テスト全体が終わらない */
const alive = new Set();
const closeAll = async () => { for (const x of [...alive].reverse()) await x.close(); };
/** にせの Claude と、空の保存場所でサーバーを立てる */
async function serve({ replies = [], state, dir, lan = async () => '' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'houfu-test-')), claude = new FakeClaude(replies, state);
  const data = dir || path.join(tmp, 'data'), app = createApp({ dir: data, claude, lan }), port = await app.listen(0), base = 'http://127.0.0.1:' + port;
  const s = {
    app, claude, port, base, data,
    async call(method, p, body, headers = {}) {
      const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
    },
    async close() { if (!alive.delete(s)) return; await app.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  };
  alive.add(s);
  return s;
}
module.exports = { serve, alive, closeAll, until, sleep, good, cards };
