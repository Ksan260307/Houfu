'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Merge = require('../web/merge.js');
const { good } = require('./lib.js');

const T = Core.ymd(new Date()), day = n => Core.addDays(T, n);
const make = (id, spec = good()) => Core.newItem(Core.cleanSpec(spec, T).spec, id, [], T, id);
const state = (...items) => ({ v: 1, items });
/** base から2つに分かれて、それぞれ変えてから合わせる */
function split(base, a, b) {
  const m = Merge.copy(base), t = Merge.copy(base);
  a(m.items, m); b(t.items, t);
  const r = Merge.states(base, m, t, T), back = Merge.states(base, t, m, T);
  return Object.assign(r, { back });
}
const every = () => ({ ...good(), parts: [
  { id: 'count', type: 'counter', title: '回数', cfg: { goal: 5, step: 1 } }, { id: 'money', type: 'meter', title: '貯金', cfg: { goal: 1000 } },
  { id: 'words', type: 'cards', title: 'カード', cfg: { cards: [{ f: 'a', b: 'あ' }, { f: 'b', b: 'い' }] } }, { id: 'focus', type: 'timer', title: '集中', cfg: { minutes: 15, feeds: 'money' } },
  { id: 'cal', type: 'calendar', title: '印', cfg: {} }, { id: 'stop', type: 'quit', title: 'やめる', cfg: { thing: 'x' } }, { id: 'list', type: 'checklist', title: '一覧', cfg: { items: ['い', 'ろ', 'は'] } },
  { id: 'weight', type: 'log', title: '体重', cfg: {} }, { id: 'diary', type: 'journal', title: '日記', cfg: {} }, { id: 'sum', type: 'calc', title: '計算', cfg: { inputs: [{ key: 'x', label: 'x' }, { key: 'y', label: 'y' }], outputs: [{ label: 'z', expr: 'x+y' }] } }
] });

test('両方で進めた記録が、どちらも残る', () => {
  const base = state(make('i1', every())), d0 = base.items[0].data;
  d0.count.log[T] = 2; d0.money.adds.push({ t: day(-1), n: 100 }, { t: day(-1), n: 5 }); d0.cal.days[day(-1)] = 1; d0.weight.pts.push({ t: day(-1), v: 60 }); d0.list.done['k:い'] = day(-1); d0.sum.vals.push({ k: 'x', v: 1 });
  const r = split(base, ([i]) => {
    const d = i.data; d.count.log[T] += 1; d.money.adds.push({ t: T, n: 50 }); d.words.box['k:a'] = { lv: 1, due: day(1) }; d.words.log[T] = 1; d.cal.days[T] = 1; d.weight.pts[0].v = 61; d.diary.entries.push({ t: T, q: '', a: 'スマホ' });
    d.list.done['k:ろ'] = T; delete d.list.done['k:い']; d.stop.resets.push(T); d.stop.since = T; d.sum.vals = [{ k: 'x', v: 7 }]; i.act[T] = 3;
  }, ([i]) => {
    const d = i.data; d.count.log[T] += 1; d.money.adds.splice(1, 1); d.money.adds.push({ t: T, n: 50 }); d.words.box['k:b'] = { lv: 2, due: day(3) }; d.words.log[T] = 1; d.cal.days[T] = 1; d.weight.pts.push({ t: T, v: 59 }); d.diary.entries.push({ t: T, q: '', a: 'PC' });
    d.list.done['k:は'] = T; d.sum.vals.push({ k: 'y', v: 2 }); i.act[T] = 2;
  });
  for (const x of [r, r.back]) {
    const [i] = x.items, d = i.data;
    assert.equal(d.count.log[T], 4, '同じ「＋1」でも、両方の分を足す'); assert.deepEqual(d.money.adds, [{ t: day(-1), n: 100 }, { t: T, n: 50 }, { t: T, n: 50 }]);
    assert.deepEqual(d.words.box, { 'k:a': { lv: 1, due: day(1) }, 'k:b': { lv: 2, due: day(3) } }); assert.equal(d.words.log[T], 2);
    assert.deepEqual(d.cal.days, { [day(-1)]: 1, [T]: 1 }); assert.deepEqual(d.weight.pts, [{ t: day(-1), v: 61 }, { t: T, v: 59 }]);
    assert.deepEqual(d.diary.entries.map(e => e.a).sort(), ['PC', 'スマホ']); assert.deepEqual(d.list.done, { 'k:ろ': T, 'k:は': T }); assert.deepEqual(d.stop, { since: T, best: 0, resets: [T] });
    assert.deepEqual(d.sum.vals.sort((a, b) => a.k < b.k ? -1 : 1), [{ k: 'x', v: 7 }, { k: 'y', v: 2 }]); assert.equal(i.act[T], 5);
  }
});

test('片方だけが変えたら、そのまま。何も変えていなければ、何も変わらない', () => {
  const base = state(make('i1', every()), make('i2'));
  assert(Merge.same(split(base, () => {}, () => {}).items, base.items));
  const r = split(base, () => {}, ([i]) => { i.data.count.log[T] = 4; i.spec.title = '新しい名前'; i.spec.parts.reverse(); });
  assert.equal(r.items[0].data.count.log[T], 4); assert.equal(r.items[0].spec.title, '新しい名前'); assert.equal(r.items[0].spec.parts[0].id, 'sum');
  assert(Merge.same(r.items, r.back.items)); assert.deepEqual(r.items.map(i => i.id), ['i1', 'i2']);
});

test('足した抱負は両方残り、消した抱負は消える。消した後にも使っていたら残す', () => {
  const base = state(make('a'), make('b'), make('c'));
  const r = split(base, s => { s.unshift(make('new1')); s.splice(s.findIndex(i => i.id === 'a'), 1); s.splice(s.findIndex(i => i.id === 'b'), 1); }, s => { s.unshift(make('new2')); s.find(i => i.id === 'b').act[T] = 1; });
  assert.deepEqual(r.items.map(i => i.id).sort(), ['b', 'c', 'new1', 'new2']); assert.deepEqual(r.back.items.map(i => i.id).sort(), ['b', 'c', 'new1', 'new2']);
});

test('PC で作り直した画面と、スマホで進めた記録が合わさる', () => {
  const base = state(make('i1')), next = good(); next.title = '作り直し'; next.parts.splice(1, 1); next.parts.push({ id: 'diary', type: 'journal', title: '日記', cfg: {} });
  const r = split(base, ([i]) => { i.data.speak.log[T] = 15; i.data.helped.log[T] = 1; i.data.phrases.log[T] = 8; }, ([i]) => { Core.applySpec(i, Core.cleanSpec(next, T).spec, T); i.data.diary.entries.push({ t: T, q: '', a: 'x' }); });
  for (const x of [r, r.back]) {
    const [i] = x.items;
    assert.equal(i.spec.title, '作り直し'); assert.deepEqual(i.spec.parts.map(p => p.id), ['phrases', 'speak', 'days', 'diary']); assert.equal(i.prev.spec.parts.length, 4);
    assert.equal(i.data.speak.log[T], 15); assert.equal(i.data.phrases.log[T], 8); assert.equal(i.data.helped.log[T], 1, '外した部品の記録も、前の画面に戻せるように残す'); assert.equal(i.data.diary.entries.length, 1);
  }
});

test('設定は、変えた所どうしが合わさる。同じ所なら手元を残す', () => {
  const base = state(make('i1', every()));
  const r = split(base, ([i]) => { i.spec.title = 'スマホ'; i.spec.parts[6].cfg.items.push('に'); i.spec.parts[0].cfg.goal = 9; }, ([i]) => { i.spec.title = 'PC'; i.spec.color = 'sora'; i.spec.parts[6].cfg.items.push('ほ'); i.spec.parts[6].cfg.items.shift(); i.spec.parts[0].cfg.unit = '杯'; });
  const s = r.items[0].spec; assert.equal(s.title, 'スマホ'); assert.equal(r.back.items[0].spec.title, 'PC'); assert.equal(s.color, 'sora');
  assert.deepEqual([...s.parts[6].cfg.items].sort(), ['に', 'は', 'ほ', 'ろ'].sort()); assert.equal(s.parts[0].cfg.goal, 9); assert.equal(s.parts[0].cfg.unit, '杯');
});

test('動いていたタイマーが両方で終わっても、記録は1回分', () => {
  const base = state(make('i1', every())), end = Date.now() - 1000, on = Core.ymd(new Date(end)); Object.assign(base.items[0].data.focus, { end, len: 15 });
  const done = ([i]) => { const d = i.data.focus; d.log[on] = (d.log[on] || 0) + 15; i.act[on] = (i.act[on] || 0) + 1; Core.feed(i, i.spec.parts[3], 15, on); d.end = 0; };
  let [i] = split(base, s => { done(s); s[0].data.count.log[T] = 1; }, done).items;
  assert.equal(i.data.focus.log[on], 15); assert.equal(i.data.money.adds.length, 1); assert.equal(i.act[on], 1); assert.equal(i.data.count.log[T], 1); assert.equal(i.data.focus.end, 0);
  [i] = split(base, () => {}, done).items; assert.equal(i.data.focus.log[on], 15); assert.equal(i.data.focus.end, 0);
});

test('はじめて合わせる時は、両方の抱負を並べ、同じ抱負の記録は二重に数えない', () => {
  const pc = state(make('a'), make('same')), phone = state(make('b'), make('same'));
  pc.items[1].data.helped.log[T] = 3; phone.items[1].data.helped.log[T] = 2; phone.items[1].data.helped.log[day(-1)] = 1; phone.items[1].spec.title = '前の画面'; phone.items[1].spec.parts.pop();
  const r = Merge.states(null, phone, pc, T), it = r.items.find(i => i.id === 'same');
  assert.deepEqual(r.items.map(i => i.id), ['b', 'a', 'same']); assert.deepEqual(it.data.helped.log, { [T]: 3, [day(-1)]: 1 }); assert.equal(it.spec.title, '駅前で道案内できる私'); assert.equal(it.prev.spec.title, '前の画面');
  assert(Merge.same(Merge.states(null, state(), pc, T), pc));
});

test('中身を入れ替えても、画面が握っている抱負や記録は同じもののまま', () => {
  const s = state(make('i1', every())), [it] = s.items, d = it.data.diary, p = it.spec.parts[8]; d.entries.push({ t: T, q: '', a: '1' }, { t: T, q: '', a: '2' });
  const e = d.entries[1], next = Merge.copy(s); next.items.unshift(make('i0')); next.items[1].data.diary.entries.shift(); next.items[1].data.count.log[T] = 5; delete next.items[1].act[T];
  Merge.into(s, next);
  assert(Merge.same(s, next)); assert.equal(s.items[1], it); assert.equal(it.data.diary, d); assert.equal(it.spec.parts[8], p); assert.equal(d.entries[0], e);
});

test('でたらめに進めても、足し算が合い、順番を入れかえても同じ結果になる', () => {
  let seed = 7; const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  for (let round = 0; round < 150; round++) {
    const base = state(make('i1', every()));
    const play = n => ([i]) => { const d = i.data; for (let k = 0; k < n; k++) { const on = day(-rnd(3)); [() => { d.count.log[on] = (d.count.log[on] || 0) + 1; }, () => { d.money.adds.push({ t: on, n: 1 + rnd(3) }); }, () => { if (d.money.adds.length) d.money.adds.pop(); }, () => { d.cal.days[on] = 1; }, () => { d.diary.entries.push({ t: on, q: '', a: String(rnd(4)) }); }][rnd(5)](); } };
    play(6)(base.items); const sum = s => Object.values(s.items[0].data.count.log).reduce((a, b) => a + b, 0);
    const m = Merge.copy(base), t = Merge.copy(base); play(rnd(6))(m.items); play(rnd(6))(t.items);
    const r = Merge.states(base, m, t, T), back = Merge.states(base, t, m, T);
    assert.equal(sum(r), sum(m) + sum(t) - sum(base)); assert.equal(sum(back), sum(r));
    const key = s => s.items[0].data.money.adds.concat(s.items[0].data.diary.entries).map(x => JSON.stringify(x)).sort();
    assert.deepEqual(key(back), key(r)); assert(Merge.same(Merge.states(r, r, r, T), r));
  }
});
