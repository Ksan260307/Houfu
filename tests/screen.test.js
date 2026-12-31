'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
try { require.resolve('jsdom'); } catch { return void test('画面', { skip: 'jsdom が要ります: npm install --no-save jsdom' }, () => {}); }
const { serve, closeAll, until, sleep, good } = require('./lib.js');
const { open, item, day } = require('./screen.js');

test.afterEach(closeAll);

const write = (a, wish = '英語で道案内できるようになる') => a.type('textarea', wish).click('次へ');
const make = a => a.click('Claudeに画面を作ってもらう');

test('抱負を書く → 作っている様子が見える → 本物の部品で見せる → 使い始める', async () => {
  const a = await open({ replies: [{ spec: good(), slow: 250 }] });
  await a.see('PCのClaude（Pro）で作ります');
  write(a).click('旅行').click('15分'); make(a);
  assert(a.text().includes('あなたの画面を考えています'));
  await a.see('道案内フレーズ'); assert(a.d.querySelector('.phases .now')); assert(!a.text().includes('できあがり'));
  await a.see('できあがり'); assert.match(a.s.claude.asked[0].prompt, /「旅行」/);
  assert.equal(a.d.querySelectorAll('.grid .card').length, 4); assert(a.d.querySelector('.grid [inert]')); assert(a.text().includes('先に言い回しを覚えるため')); assert.equal(a.find('覚えた').length, 0, '見本は押せない');
  a.click('この画面で始める');
  a.cbtn('道案内フレーズ', 'Phrase 0').cbtn('道案内フレーズ', '覚えた').cbtn('実際に案内', '＋1');
  const it = (await a.saved()).items[0];
  assert.equal(it.wish, '英語で道案内できるようになる'); assert.equal(Object.keys(it.data.helped.log).length, 1); assert.equal(it.answers.length, 2);
  await until(() => a.s.app.jobs.view() === null, '受け取った後の片づけ');
  a.cbtn('声に出す', '始める'); a.clock.add(15 * 60e3 + 500);
  await until(async () => Object.values((await a.data()).speak.log)[0] === 15, 'タイマー'); assert.equal(Object.keys((await a.data()).days.days).length, 1, '連動');
  const b = await open({ server: a.s }); b.click('駅前で'); assert(b.card('実際に案内').textContent.includes('1')); await b.close();
  assert.deepEqual(a.errs, []); await a.close();
});

test('ログインしていなければ、つないでから続きを自動で進める', async () => {
  const a = await open({ replies: [{ spec: good() }], state: { loggedIn: false } });
  await a.see('Claudeにログインしていません'); write(a); make(a);
  await a.see('Claudeにログイン'); a.click('ログインの窓を開く'); await a.see('窓を開きました'); assert.equal(a.s.claude.logins, 1);
  a.s.claude.state.loggedIn = true;
  await a.see('できあがり'); assert.deepEqual(a.errs, []); await a.close();
  const b = await open({ state: { found: false, loggedIn: false } });
  await b.see('Claude Codeが見つかりません'); b.click('つなぐ'); await b.see('デスクトップアプリを入れる'); assert.equal(b.d.querySelector('.steps a').rel, 'noopener noreferrer');
  b.w.App.back(); write(b).click('Claudeを使わずに'); b.click('この画面で始める'); assert.equal((await b.saved()).items.length, 1); assert.equal(b.s.claude.asked.length, 0); await b.close();
});

test('案を見て直してもらう。だめだった時は前の案に戻れる', async () => {
  const less = good(); less.parts.splice(2, 1); less.title = '軽くした画面';
  const a = await open({ replies: [{ spec: good() }, { fail: 'limit' }, { spec: less }] });
  write(a); make(a); await a.see('できあがり');
  a.type('.refine textarea', 'タイマーはいらない').click('Claudeに直してもらう'); await a.see('にせの失敗：limit');
  a.click('前の案に戻る'); assert.equal(a.d.querySelector('.hero h1').textContent, '駅前で道案内できる私');
  a.type('.refine textarea', 'タイマーはいらない').click('Claudeに直してもらう'); await a.see('軽くした画面');
  assert.match(a.s.claude.asked[2].prompt, /直してほしいこと\n「タイマーはいらない」/); assert.match(a.s.claude.asked[2].prompt, /今の設計図/);
  await a.see('できあがり'); a.click('この画面で始める'); assert.equal((await a.saved()).items[0].spec.parts.length, 3); assert.deepEqual(a.errs, []); await a.close();
});

test('使っている画面を直すと、残した部品の記録は続き、前の画面にも戻せる', async () => {
  const next = good(); next.parts.splice(1, 1); next.parts.push({ id: 'tips', type: 'note', title: '聞き返す時', why: '', w: 'full', cfg: { lines: ['Sorry? で大丈夫'] } });
  const it = item(good()); it.data.speak.log[day(0)] = 15; it.data.helped.log[day(0)] = 2;
  const a = await open({ items: [it], replies: [{ spec: next }] });
  a.click('駅前で').click('メニュー').click('Claudeに直してもらう').click('毎日使わない').click('Claudeに頼む');
  await a.see('直した画面'); assert(a.text().includes('外す：実際に案内')); assert(a.text().includes('足す：聞き返す時')); assert(a.card('声に出す').textContent.includes('15分'));
  a.click('この画面に変える'); assert(a.card('声に出す').textContent.includes('今日 15分'));
  a.click('メニュー').click('前の画面に戻す').click('戻す', a.find('戻す').length - 1); assert(a.card('実際に案内').textContent.includes('2')); assert.deepEqual(a.errs, []); await a.close();
});

test('失敗は理由を見せて、もう一度・Claudeなし・やめるを選べる', async () => {
  const a = await open({ replies: [{ fail: 'timeout' }, { fail: 'login' }, { hang: true }] });
  write(a); make(a); await a.see('にせの失敗：timeout'); a.click('もう一度ためす'); await a.see('にせの失敗：login'); assert.equal(a.find('もう一度ためす').length, 0);
  a.click('Claudeとつなぐ'); await a.see('Claudeとつながっています'); a.click('画面づくりを続ける'); await until(() => a.s.claude.asked.length === 3, '3回目の頼み');
  a.click('やめる'); await until(() => a.s.app.jobs.view() === null, '取り消し'); await sleep(900); assert(!a.text().includes('作っています')); assert.deepEqual(a.errs, []); await a.close();
});

test('画面を閉じても続き、開き直すとできあがりを受け取れる', async () => {
  const s = await serve({ replies: [{ spec: good(), slow: 60 }] });
  const a = await open({ server: s }); write(a); make(a); await until(() => s.claude.asked.length, '頼み'); await a.close();
  const b = await open({ server: s }); await b.see('画面ができました'); b.click('見てみる'); await b.see('できあがり');
  b.click('はじめから作り直してもらう'); await b.see('画面を作れませんでした'); await b.close(); await s.close();
});

test('2つの画面で使っても、両方の分が残る。つながらない間は待って保存する', async () => {
  const s = await serve(), a = await open({ server: s, items: [item(good())] }), b = await open({ server: s });
  a.click('駅前で').cbtn('実際に案内', '＋1'); assert.equal((await a.data()).helped.log[day(0)], 1);
  b.click('駅前で').cbtn('実際に案内', '＋1'); await until(async () => (await b.data()).helped.log[day(0)] === 2, '両方の「＋1」'); assert(b.card('実際に案内').textContent.includes('2'));
  a.w.document.dispatchEvent(new a.w.Event('visibilitychange')); await until(() => a.card('実際に案内').textContent.includes('2'), 'ほかの画面の変更が届く');
  a.down(true); a.cbtn('実際に案内', '＋1'); await a.see('つながったら保存します'); assert.equal((await a.data()).helped.log[day(0)], 2);
  a.down(false); await until(async () => (await a.data()).helped.log[day(0)] === 3, 'つながってからの保存'); assert.equal(a.d.getElementById('net').textContent, '');
  await a.close(); await b.close(); await s.close();
});

test('返事だけ届かなかった保存を、二重に数えない。文字を打っている間に届いた変更でも、打った文は残る', async () => {
  const diary = { id: 'diary', type: 'journal', title: '日記', cfg: {} }, spec = good(); spec.parts.push(diary);
  const s = await serve(), a = await open({ server: s, items: [item(spec)] }), other = async fn => { const { body } = await s.call('GET', '/api/sync?rev='); fn(body.state.items[0]); assert.equal((await s.call('PUT', '/api/state', { rev: body.rev, by: 'other', state: body.state })).status, 200); };
  a.click('駅前で'); a.lose(1); a.cbtn('実際に案内', '＋1'); await until(() => s.app.store.state.items[0].data.helped.log[day(0)] === 1, 'PC には届いた');
  await other(it => { it.data.helped.log[day(0)] += 1; });
  await until(async () => a.card('実際に案内').textContent.includes('2') && !a.d.getElementById('net').textContent, 'つながり直す'); await sleep(50); assert.equal((await a.data()).helped.log[day(0)], 2);
  const box = a.card('日記').querySelector('textarea'); box.focus(); a.type(box, '打っている途中');
  await other(it => { it.data.diary.entries.push({ t: day(0), q: '', a: 'ほかの画面' }); });
  a.w.document.dispatchEvent(new a.w.Event('visibilitychange')); await sleep(150); assert.equal(a.card('日記').querySelector('textarea'), box, '打っている間は描き直さない');
  [...a.card('日記').querySelectorAll('button')].find(b => /残す/.test(b.textContent)).click();
  assert.deepEqual((await a.data()).diary.entries.map(e => e.a), ['ほかの画面', '打っている途中']);
  await a.close(); await s.close();
});

test('スマホのアプリとつなぐ：合言葉と番地の入ったリンクを出す', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' }), a = await open({ server: s, items: [item(good())], agent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' });
  a.click('メニュー').click('スマホのアプリとつなぐ'); const link = await until(() => a.d.querySelector('a.btn'), 'リンク');
  assert.equal(link.getAttribute('href'), 'houfu://pair?k=' + s.app.phone.key + '&at=127.0.0.2:' + s.port); assert.equal(s.app.phone.on, true);
  await a.close(); const pc = await open({ server: s }); pc.click('メニュー'); assert.equal(pc.find('アプリとつなぐ').length, 0); await pc.close(); await s.close();
});

test('スマホで使う：QR コードを出し、読み取ったスマホには PC だけの操作を出さない', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' }), a = await open({ server: s, items: [item(good())] });
  a.click('メニュー').click('スマホで使う'); await a.see('スマホから使えるようにする'); a.click('スマホから使えるようにする'); await until(() => a.d.querySelector('.qr path'), 'QR'); assert(a.d.querySelector('.qr path').getAttribute('d').length > 500);
  a.click('QRコードを作り直す').click('作り直す', a.find('作り直す').length - 1); await until(() => a.toast() === '作り直しました', '作り直し');
  a.click('スマホから使うのをやめる'); await a.see('スマホからも開けます'); await a.close(); await s.close();
});

test('バックアップを書き出して、戻せる', async () => {
  const a = await open({ items: [item(good())] }); a.click('メニュー').click('バックアップを書き出す');
  assert.match(a.opened[1], /^抱負バックアップ-\d{4}-\d\d-\d\d\.json$/);
  assert.equal(JSON.parse(await new Promise(ok => { const r = new a.w.FileReader(); r.onload = () => ok(r.result); r.readAsText(a.opened[0]); })).items.length, 1); await a.close();
});
