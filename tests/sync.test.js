'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Merge = require('../web/merge.js');
const Sync = require('../android/app/www/sync.js');
const { serve, good } = require('./lib.js');
const T = Core.ymd(new Date()), make = id => Core.newItem(Core.cleanSpec(good(), T).spec, id, [], T, id);

/** スマホのアプリの代わり。lose: 次の保存は PC に届くが返事が来ない */
function phone(s, items = []) {
  const p = { S: { v: 1, items, pending: null }, file: '', lose: false, away: false, drawn: 0 };
  const took = s.app.store.took;
  p.sync = Sync.make({ state: () => p.S, today: () => T, changed: () => { p.drawn++; }, keep: () => { p.file = JSON.stringify({ ...p.S, sync: p.sync.dump() }); },
    ask: async b => {
      if (p.away) throw { kind: 'away' };
      b = JSON.parse(JSON.stringify(b)); let r;
      if (b.state) { if (!s.app.store.save(b.state, b.rev, b.me, b.no)) throw { kind: 'conflict', data: { rev: s.app.store.rev, state: Merge.copy(s.app.store.state), got: took.get(b.me) || '' } }; r = { rev: s.app.store.rev }; }
      else r = { rev: s.app.store.rev, state: b.rev === s.app.store.rev ? undefined : Merge.copy(s.app.store.state) };
      if (b.state && p.lose) { p.lose = false; throw { kind: 'away' }; }
      return { ...r, got: took.get(b.me) || '' };
    } });
  p.reopen = () => { const raw = JSON.parse(p.file); p.S = Core.cleanState(raw, T); p.S.pending = null; p.sync.load(raw.sync); };
  return p;
}
const pc = (s, fn) => { const x = Merge.copy(s.app.store.state); fn(x.items); assert(s.app.store.save(x, s.app.store.rev, 'pc')); };
const n = x => x.items.find(i => i.id === 'a').data.helped.log[T] || 0;

test('PC で作った画面がアプリに入り、離れて進めた分も両方そろう。返事が消えても二重に数えない', async () => {
  const s = await serve();
  try {
    pc(s, l => l.push(make('a'))); const p = phone(s, [make('b')]), add = () => { p.S.items.find(i => i.id === 'a').data.helped.log[T] = n(p.S) + 1; };
    await p.sync.run(); assert.deepEqual(p.S.items.map(i => i.id).sort(), ['a', 'b']); assert(Merge.same(p.S.items, s.app.store.state.items)); assert.equal(p.drawn, 1);
    const { rev } = s.app.store; await p.sync.run(); assert.equal(s.app.store.rev, rev, '変わっていなければ送らない'); assert.equal(p.drawn, 1);
    p.away = true; add(); await assert.rejects(p.sync.run()); pc(s, l => { l.find(i => i.id === 'a').data.helped.log[T] = 1; }); p.away = false;
    await p.sync.run(); assert.equal(n(p.S), 2); assert.equal(n(s.app.store.state), 2);
    add(); p.lose = true; await assert.rejects(p.sync.run()); assert.equal(n(s.app.store.state), 3); p.reopen(); add(); pc(s, l => { l.find(i => i.id === 'a').data.helped.log[T] += 1; });
    await p.sync.run(); assert.equal(n(p.S), 5); assert.equal(n(s.app.store.state), 5);
    add(); p.lose = true; await assert.rejects(p.sync.run()); s.app.store.took.clear(); await p.sync.run(); assert.equal(n(s.app.store.state), 6, 'PC を開き直した後');
    p.S.items = p.S.items.filter(i => i.id !== 'b'); await p.sync.run(); assert.deepEqual(s.app.store.state.items.map(i => i.id), ['a']);
  } finally { await s.close(); }
});
