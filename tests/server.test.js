'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { createHash, createHmac, randomBytes } = require('node:crypto');
const path = require('node:path');
const Core = require('../web/core.js');
const { serve, until, good } = require('./lib.js');
const { inspect, merge, partial, glimpse } = require('../server/design.js');

const TODAY = Core.ymd(new Date());
const order = { kind: 'new', wish: '英語で道案内できるようになる', answers: [{ q: '何のため？', a: '旅行' }] };
const finished = s => until(() => { const j = s.app.jobs.view(); return j && /done|failed/.test(j.step) && j; }, '画面づくり');
/** Host や Origin を好きに変えて頼む */
const raw = (port, host, options) => new Promise((ok, no) => {
  const q = http.request({ host, port, ...options }, r => { let t = ''; r.on('data', d => { t += d; }).on('end', () => ok({ status: r.statusCode, headers: r.headers, text: t })); });
  q.on('error', no); q.end(options.body);
});

test('頼むと、進みぐあいを見せながら画面ができて、受け取るまで残る', async () => {
  const s = await serve({ replies: [{ spec: good(), slow: 60 }] });
  try {
    const r = await s.call('POST', '/api/job', order);
    assert.equal(r.status, 200); assert.equal(r.body.job.step, 'think');
    const seen = await until(() => { const j = s.app.jobs.view(); return j.step === 'write' && j.seen.parts.length && j; }, '書きかけ');
    assert.equal(seen.seen.title, '駅前で道案内できる私');
    assert.equal((await s.call('POST', '/api/job', order)).body.code, 'running');
    const j = await finished(s);
    assert.equal(j.step, 'done'); assert.equal(j.spec.parts.length, 4); assert.equal(j.dropped, 0);
    const [asked] = s.claude.asked;
    assert.match(asked.prompt, /英語で道案内/); assert.match(asked.prompt, /何のため？ → 「旅行」/); assert.match(asked.system, /使える部品/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.data, 'job.json'), 'utf8')).step, 'done');
    await s.call('DELETE', '/api/job?id=' + j.id);
    assert.equal((await s.call('GET', '/api/sync?rev=')).body.job, null); assert(!fs.existsSync(path.join(s.data, 'job.json')));
  } finally { await s.close(); }
});

test('使えない所だけを直してもらって、重ねる', async () => {
  const bad = good();
  bad.parts[0].cfg.feeds = 'nothing'; bad.parts.push({ id: 'cost', type: 'calc', title: '計算', why: '', w: 'full', cfg: { inputs: [], outputs: [{ label: '残り', expr: '10/helped' }] } });
  const cards = JSON.parse(JSON.stringify(bad.parts[0])); cards.cfg.feeds = 'days';
  const s = await serve({ replies: [{ spec: bad }, { spec: { parts: [cards], remove: ['cost'] } }] });
  try {
    await s.call('POST', '/api/job', order);
    const j = await finished(s);
    assert.equal(j.step, 'done'); assert.deepEqual(j.spec.parts.map(p => p.id), ['phrases', 'helped', 'speak', 'days']); assert.equal(j.spec.parts[0].cfg.feeds, 'days');
    const [, second] = s.claude.asked;
    assert.match(second.prompt, /phrases（cards）：cfg\.feeds の「nothing」/); assert.match(second.prompt, /「残り」の式 10\/helped/);
  } finally { await s.close(); }
});

test('直しきれなくても、使える部分があれば見せる。何も使えなければ失敗にする', async () => {
  const odd = good(); odd.parts[1].type = 'rocket';
  let s = await serve({ replies: [{ spec: odd }, { fail: 'busy' }] });
  try { await s.call('POST', '/api/job', order); const j = await finished(s); assert.equal(j.step, 'done'); assert.equal(j.spec.parts.length, 3); assert.equal(j.dropped, 1); } finally { await s.close(); }
  const none = { ...good(), parts: [] };
  s = await serve({ replies: [{ spec: none }, { spec: { parts: [], remove: [] } }, { spec: { parts: [], remove: [] } }] });
  try { await s.call('POST', '/api/job', order); const j = await finished(s); assert.equal(j.step, 'failed'); assert.equal(j.error.code, 'broken'); assert.equal(s.claude.asked.length, 3); } finally { await s.close(); }
});

test('使っている画面を直す時は、数だけを渡して日記の文は渡さない', async () => {
  const s = await serve({ replies: [{ spec: good() }] });
  try {
    const spec = Core.cleanSpec({ ...good(), parts: [...good().parts, { id: 'diary', type: 'journal', title: '日記', cfg: {} }] }, TODAY).spec, it = Core.newItem(spec, '道案内', [], TODAY, 'i1');
    it.data.diary.entries.push({ t: TODAY, q: '', a: 'ひみつの気持ち' }); it.data.helped.log[TODAY] = 3;
    const { body: { rev } } = await s.call('GET', '/api/start');
    assert.equal((await s.call('PUT', '/api/state', { rev, state: { items: [it] } })).status, 200);
    await s.call('POST', '/api/job', { kind: 'fix', item: 'i1', ask: 'タイマーはいらない' });
    assert.equal((await finished(s)).step, 'done');
    const [{ prompt: input }] = s.claude.asked;
    assert.match(input, /タイマーはいらない/); assert.match(input, /helped（実際に案内）: 今の値 3/); assert.match(input, /diary（日記）: 今の値 1/); assert(!input.includes('ひみつ'));
    assert.equal((await s.call('POST', '/api/job', { kind: 'fix', item: 'なし', ask: 'x' })).body.code, 'bad');
  } finally { await s.close(); }
});

test('途中でやめられて、止まった分は次に知らせる', async () => {
  const s = await serve({ replies: [{ hang: true }, { hang: true }] });
  try {
    const { body: { job } } = await s.call('POST', '/api/job', order), run = s.app.jobs.job;
    await s.call('DELETE', '/api/job?id=' + job.id); await run.done;
    assert.equal(run.error.code, 'cancelled'); assert.equal(s.app.jobs.view(), null);
    await s.call('POST', '/api/job', order); await s.app.jobs.close();
    const again = await serve({ dir: s.data });
    try { const j = again.app.jobs.view(); assert.equal(j.step, 'failed'); assert.equal(j.error.code, 'stopped'); assert.equal(j.order.wish, order.wish); } finally { await again.close(); }
  } finally { await s.close(); }
});

test('使えない時は頼まずに、つなぎ方へ案内する', async () => {
  const s = await serve({ state: { loggedIn: false } });
  try {
    assert.equal((await s.call('GET', '/api/claude')).body.loggedIn, false);
    assert.equal((await s.call('POST', '/api/job', order)).body.code, 'login'); assert.equal(s.app.jobs.view(), null);
    assert.deepEqual((await s.call('POST', '/api/claude/login', {})).body, { opened: true }); assert.equal(s.claude.logins, 1);
    s.claude.state.found = false;
    assert.equal((await s.call('POST', '/api/job', order)).body.code, 'missing'); assert.equal(s.claude.asked.length, 0);
  } finally { await s.close(); }
});

test('2つの画面が同じ操作をしても、片方を送り直しと取り違えない', async () => {
  const s = await serve(), put = (rev, by, ...ids) => s.call('PUT', '/api/state', { rev, by, state: { items: ids.map(id => Core.newItem(Core.cleanSpec(good(), TODAY).spec, id, [], TODAY, id)) } });
  try {
    const r0 = (await s.call('GET', '/api/start')).body.rev, r1 = (await put(r0, 'pc', 'a')).body.rev;
    assert.equal((await put(r0, 'phone', 'a')).status, 409, '中身が同じでも、別の画面からなら読み込み直す');
    assert.equal((await put(r0, 'pc', 'a')).body.rev, r1, '返事が届かなかった保存のやり直し');
    const r2 = await put(r0, 'pc', 'a', 'b'); assert.equal(r2.status, 200, '返事が届かないうちに進んだ分も、同じ画面からなら受け取る');
    assert.equal((await put(r2.body.rev, 'phone', 'a', 'b', 'c')).status, 200);
    assert.equal((await put(r0, 'pc', 'a')).status, 409, 'ほかの画面が先に変えた後は受け取らない');
  } finally { await s.close(); }
});

test('保存は版が合う時だけ。壊れたら1つ前から戻す', async () => {
  const s = await serve();
  const it = id => Core.newItem(Core.cleanSpec(good(), TODAY).spec, id, [], TODAY, id);
  try {
    const { body: { rev } } = await s.call('GET', '/api/start'), one = { rev, state: { items: [it('a')] } };
    const r = await s.call('PUT', '/api/state', one); assert.equal(r.status, 200);
    assert.equal((await s.call('PUT', '/api/state', one)).status, 200, '同じ保存のやり直しは通す');
    const late = await s.call('PUT', '/api/state', { rev, state: { items: [it('b')] } });
    assert.equal(late.status, 409); assert.equal(late.body.state.items[0].id, 'a'); assert.equal(late.body.rev, r.body.rev);
    assert.equal((await s.call('GET', '/api/sync?rev=' + r.body.rev)).body.state, undefined);
    assert.equal((await s.call('PUT', '/api/state', { rev: r.body.rev, state: { items: [it('a'), it('b')] } })).status, 200);
    assert.equal((await s.call('PUT', '/api/state', { rev: '', state: { items: 'x' } })).status, 400);
    assert.equal(fs.readdirSync(path.join(s.data, 'backup')).length, 1);
    fs.writeFileSync(path.join(s.data, 'houfu.json'), '{"items":[{');
    const again = await serve({ dir: s.data });
    try {
      const b = (await again.call('GET', '/api/start')).body;
      assert.deepEqual(b.state.items.map(i => i.id), ['a']); assert.match(b.notice, /1つ前/); assert(fs.readdirSync(s.data).some(n => n.startsWith('houfu.broken-')));
    } finally { await again.close(); }
  } finally { await s.close(); }
});

test('よそのページや、合言葉のないスマホは通さない', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' });              // 家の Wi-Fi 側の番地の代わり
  try {
    const own = { path: '/api/start', headers: { Host: '127.0.0.1:' + s.port } };
    assert.equal((await raw(s.port, '127.0.0.1', own)).status, 200);
    assert.equal((await raw(s.port, '127.0.0.1', { ...own, headers: { Host: 'evil.example' } })).status, 403);
    assert.equal((await raw(s.port, '127.0.0.1', { ...own, headers: { ...own.headers, Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await s.call('POST', '/api/job', null)).status, 415);
    assert.equal((await raw(s.port, '127.0.0.1', { path: '/../package.json', headers: own.headers })).status, 404);
    assert.equal((await raw(s.port, '127.0.0.1', { path: '/data/settings.json', headers: own.headers })).status, 404);
    await assert.rejects(raw(s.port, '127.0.0.2', { path: '/' }), '頼まれるまで窓口を開けない');

    const on = (await s.call('POST', '/api/phone', { on: true })).body;
    assert.equal(on.url, 'http://127.0.0.2:' + s.port + '/'); assert(on.qr.size > 30);
    const phone = (p, o = {}) => raw(s.port, '127.0.0.2', { path: p, ...o, headers: { Host: '127.0.0.2:' + s.port, ...(o.body ? { 'Content-Type': 'application/json' } : {}), ...o.headers } });
    assert.equal((await phone('/')).status, 200); assert.equal((await phone('/api/start')).status, 401);
    assert.equal((await phone('/api/enter', { method: 'POST', body: '{"key":"x"}' })).status, 401);
    const key = JSON.parse(fs.readFileSync(path.join(s.data, 'settings.json'), 'utf8')).key;
    const pass = await phone('/api/enter', { method: 'POST', body: JSON.stringify({ key }) }), Cookie = pass.headers['set-cookie'][0].split(';')[0];
    assert.match(pass.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    const got = await phone('/api/start', { headers: { Cookie } }); assert.equal(got.status, 200); assert.equal(JSON.parse(got.text).local, false);
    for (const [method, p] of [['GET', '/api/phone'], ['POST', '/api/phone'], ['POST', '/api/claude/login']]) assert.equal((await phone(p, { method, headers: { Cookie }, body: method === 'POST' ? '{}' : undefined })).status, 403, p);
    await s.call('POST', '/api/phone', { renew: true });
    assert.equal((await phone('/api/start', { headers: { Cookie } })).status, 401, '作り直すと、前のスマホは使えない');
    await s.call('POST', '/api/phone', { on: false });
    await assert.rejects(phone('/'));
  } finally { await s.close(); }
});

test('スマホのアプリは、合言葉を送らずに持っていることだけを示して、記録をやりとりする', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' }), it = id => Core.newItem(Core.cleanSpec(good(), TODAY).spec, id, [], TODAY, id);
  const phone = (p, o = {}) => raw(s.port, '127.0.0.2', { path: p, ...o, headers: { Host: '127.0.0.2:' + s.port, 'Content-Type': 'application/json', ...o.headers } });
  try {
    const { key, at } = (await s.call('POST', '/api/pair', {})).body, seal = (...w) => createHmac('sha256', key).update(w.join('\n')).digest('hex'), hash = t => createHash('sha256').update(t).digest('hex');
    assert.equal(at, '127.0.0.2:' + s.port);
    const hello = async () => { const ask = randomBytes(16).toString('hex'), r = JSON.parse((await phone('/api/hello?ask=' + ask)).text); assert.equal(r.proof, seal('pc', ask, r.turn), '本物の PC'); return r.turn; };
    const app = async (o, turn, sent = JSON.stringify(o)) => { turn ||= await hello(); const r = await phone('/api/app', { method: 'POST', body: sent, headers: { 'X-Houfu-App': turn + '.' + seal('app', turn, hash(JSON.stringify(o))) } }); if (r.status !== 401) assert.equal(r.headers['x-houfu-proof'], seal('answer', turn, hash(r.text))); return { status: r.status, body: JSON.parse(r.text), turn }; };
    s.app.store.save({ items: [it('a')] }, s.app.store.rev);
    const first = await app({ rev: '', me: 'm1' }); assert.equal(first.status, 200); assert.deepEqual(first.body.state.items.map(i => i.id), ['a']); assert.equal(first.body.got, ''); assert.equal(first.body.at, at);
    assert.equal((await app({ rev: '' }, first.turn)).status, 401, '同じ整理券は2度使えない');
    assert.equal((await app({ rev: '' }, null, '{"rev":"x"}')).status, 401, '途中で書きかえたもの'); assert.equal((await app({ rev: '' }, 'f'.repeat(32))).status, 401);
    assert.equal((await phone('/api/app', { method: 'POST', body: '{}' })).status, 401); assert.equal((await phone('/api/hello?ask=x')).status, 400); assert.equal((await phone('/api/pair', { method: 'POST', body: '{}' })).status, 401);
    const saved = await app({ rev: first.body.rev, me: 'm1', no: 'n1', state: { items: [it('a'), it('b')] } }); assert.equal(saved.status, 200); assert.equal(saved.body.rev, s.app.store.rev);
    const same = await app({ rev: saved.body.rev, me: 'm1' }); assert.equal(same.body.state, undefined); assert.equal(same.body.got, 'n1', '届いた保存の番号'); assert.equal((await app({ rev: '', me: 'm2' })).body.got, '');
    const late = await app({ rev: first.body.rev, me: 'm2', no: 'n2', state: { items: [] } }); assert.equal(late.status, 409); assert.equal(late.body.state.items.length, 2); assert.equal(s.app.store.state.items.length, 2);
    await s.call('POST', '/api/phone', { renew: true }); assert.equal((await app({ rev: '' }, 'a'.repeat(32))).status, 401, '合言葉を作り直すと、前のアプリは使えない');
  } finally { await s.close(); }
});

test('家の Wi-Fi の番地が変わったら、窓口を開き直す', async () => {
  let at = ''; const s = await serve({ lan: async () => at });
  try {
    assert.match((await s.call('POST', '/api/pair', {})).body.error, /Wi-Fi/); at = '127.0.0.2'; const [one, two] = await Promise.all([s.call('POST', '/api/pair', {}), s.call('GET', '/api/phone')]);
    assert.equal(one.body.at, '127.0.0.2:' + s.port); assert(!one.body.error); assert.equal(two.body.on, true); assert(!two.body.error); at = '127.0.0.3'; assert.equal((await s.call('POST', '/api/pair', {})).body.at, '127.0.0.3:' + s.port);
  } finally { await s.close(); }
});

test('点検と、書きかけの読み取り', () => {
  assert.deepEqual(inspect(good(), TODAY).issues, []);
  const b = good(); b.title = 'あ'.repeat(30); b.deadline = '2020-01-01'; b.parts[1].cfg.per = 'year'; b.parts[2].cfg.minutes = 900; b.parts[3].id = 'speak';
  const { issues } = inspect(b, TODAY);
  for (const w of [/title が長すぎる/, /deadline/, /per は day\/week/, /minutes が範囲の外/, /重なっている/]) assert(issues.some(i => w.test(i)), String(w) + issues);
  for (const junk of [null, 1, 'x', [], {}, { parts: [null, 1, {}] }]) { const r = inspect(junk, TODAY); assert.equal(r.spec, null); assert(r.issues.length); }
  assert.deepEqual(merge({ title: 'a', parts: [{ id: 'x', v: 1 }, { id: 'y' }] }, { parts: [{ id: 'x', v: 2 }, { id: 'z' }], remove: ['y'] }), { title: 'a', parts: [{ id: 'x', v: 2 }, { id: 'z' }] });
  const t = JSON.stringify(good());
  for (let i = 1; i <= t.length; i++) { const p = partial(t.slice(0, i)); assert(p !== null, t.slice(0, i)); glimpse(t.slice(0, i)); }
  assert.deepEqual(glimpse(t).parts.map(p => p.type), ['cards', 'counter', 'timer', 'calendar']); assert.equal(glimpse('こんにちは'), null);
});
