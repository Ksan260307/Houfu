/* 画面づくりの進みぐあい。同時に1つだけ。画面を閉じても続き、できあがりは受け取るまで data に残す */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const Core = require('../web/core.js');
const { design } = require('./design.js');
const { ClaudeError } = require('./claude.js');
const { writeFile, readJson } = require('./store.js');

const answersOf = a => Core.field({ t: 'lo', max: 3, need: ['q', 'a'], of: { q: { t: 's', max: 60 }, a: { t: 's', max: 200 } } }, a);
const today = () => Core.ymd(new Date());
const specOf = raw => { try { return Core.cleanSpec(raw, today()).spec; } catch { return null; } };

class Jobs {
  constructor({ dir, claude, store }) {
    this.file = path.join(dir, 'job.json');
    this.claude = claude;
    this.store = store;
    this.job = this.restore();
  }
  restore() {
    const j = readJson(this.file);
    if (!j || !j.id || !j.order) return null;
    const o = j.order, order = { kind: o.kind === 'fix' ? 'fix' : 'new', item: String(o.item || ''), wish: Core.str(o.wish, 200), answers: answersOf(o.answers), ask: Core.str(o.ask, 300), base: o.base ? specOf(o.base) : null };
    const spec = j.step === 'done' ? specOf(j.spec) : null;
    if (spec) return { id: String(j.id), order, step: 'done', spec, dropped: Number(j.dropped) || 0 };
    const error = j.step === 'failed' && j.error ? { code: String(j.error.code), message: String(j.error.message) } : { code: 'stopped', message: '作っている途中でアプリが止まりました。' };
    return { id: String(j.id), order, step: 'failed', error };
  }
  keep() {
    if (this.closed) return;                                         // 作りかけの記録を残して、次に開いた時に知らせる
    if (!this.job) return fs.rmSync(this.file, { force: true });
    const { id, order, step, spec, dropped, error } = this.job;
    writeFile(this.file, JSON.stringify({ id, order, step, spec, dropped, error }));
  }
  running() { return !!this.job && this.job.step !== 'done' && this.job.step !== 'failed'; }

  /** raw: { kind: 'new'|'fix', wish, answers, ask, base, item }。base は、受け取る前の案を直す時のもとの設計図 */
  start(raw) {
    if (this.running()) throw new ClaudeError('running', 'いま別の画面を作っています。');
    const ask = Core.str(raw.ask, 300);
    let order;
    if (raw.kind === 'fix') {
      const item = this.store.state.items.find(i => i.id === raw.item);
      if (!item || !ask) throw new ClaudeError('bad', '直す画面が見つかりません。');
      order = { kind: 'fix', item: item.id, wish: item.wish, answers: item.answers, ask, base: raw.base ? specOf(raw.base) : null };
    } else {
      const wish = Core.str(raw.wish, 200), base = raw.base ? specOf(raw.base) : null;
      if (!wish || (raw.base && (!base || !ask))) throw new ClaudeError('bad', '抱負をひとこと書いてください。');
      order = { kind: 'new', item: '', wish, answers: answersOf(raw.answers), ask, base };
    }
    const job = this.job = { id: randomBytes(6).toString('hex'), order, step: 'think', seen: null, since: Date.now(), abort: new AbortController() };
    this.keep();
    job.done = this.run(job);
    return job;
  }
  async run(job) {
    const o = job.order, item = o.kind === 'fix' ? this.store.state.items.find(i => i.id === o.item) : null;
    try {
      const r = await design({
        claude: this.claude, today: today(), signal: job.abort.signal,
        order: { wish: o.wish, answers: o.answers, ask: o.ask, base: o.base || (item && item.spec), item },
        onStep: (step, seen) => { job.step = step; if (seen) job.seen = seen; }
      });
      Object.assign(job, { step: 'done', spec: r.spec, dropped: r.dropped });
    } catch (e) {
      if (!(e instanceof ClaudeError)) console.error(e);
      Object.assign(job, { step: 'failed', error: { code: e instanceof ClaudeError ? e.code : 'broken', message: e instanceof ClaudeError ? e.message : 'うまく作れませんでした。もう一度ためしてください。' } });
    }
    if (this.job === job) this.keep();
  }
  /** 作るのをやめる、またはできあがりを受け取り終える */
  clear(id) {
    if (!this.job || (id && this.job.id !== id)) return;
    if (this.job.abort) this.job.abort.abort();
    this.job = null;
    this.keep();
  }
  async close() {
    this.closed = true;
    if (this.running()) { this.job.abort.abort(); await this.job.done; }
  }
  view() {
    const j = this.job;
    if (!j) return null;
    const { id, order, step, seen, spec, dropped, error } = j;
    return { id, order, step, seen, spec, dropped, error, seconds: this.running() ? Math.round((Date.now() - j.since) / 1000) : 0 };
  }
}

module.exports = { Jobs };
