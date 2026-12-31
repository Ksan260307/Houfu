/* Android 版の画面（android/app/www）と通信（Pc.java）を、本物のサーバーにつないで動かす。jsdom と JDK がある時だけ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const Core = require('../web/core.js');
const { serve, closeAll, until, sleep, good } = require('./lib.js');

const APP = path.join(__dirname, '..', 'android', 'app'), T = Core.ymd(new Date());
const tool = n => { const f = process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', n); try { execFileSync(f || n, ['-version'], { stdio: 'ignore' }); return f || n; } catch { return ''; } };
const javac = tool('javac'); let JSDOM; try { ({ JSDOM } = require('jsdom')); } catch { /* なければ飛ばす */ }
if (!javac || !JSDOM) return void test('Android 版の同期', { skip: 'jsdom と JDK（JAVA_HOME）が要ります' }, () => {});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houfu-java-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
test.afterEach(closeAll);
test.before(() => {
  fs.writeFileSync(path.join(dir, 'Main.java'), `package io.github.ksan260307.houfu;
    public class Main { public static void main(String[] a) throws Exception {
      if (a[0].equals("clean")) { for (int i = 1; i < a.length; i++) System.out.println("[" + Pc.clean(a[i]) + "]"); return; }
      String body = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(a[2])), "UTF-8"), out;
      try { Pc.Reply r = Pc.ask(java.util.Arrays.asList(a[0].split(",")), a[1], body); out = r.status + " " + r.place + "\\n" + r.text; } catch (Pc.Trouble t) { out = t.kind; }
      new java.io.PrintStream(System.out, true, "UTF-8").print(out);
    } }`);
  execFileSync(javac, ['-encoding', 'UTF-8', '-d', dir, path.join(APP, 'src/io/github/ksan260307/houfu/Pc.java'), path.join(dir, 'Main.java')]);
});
const java = (...a) => new Promise((ok, no) => execFile(javac.replace(/javac$/, 'java'), ['-XX:TieredStopAtLevel=1', '-cp', dir, 'io.github.ksan260307.houfu.Main', ...a], { encoding: 'utf8', maxBuffer: 1e8 }, (e, out) => e ? no(e) : ok(out)));
let no = 0;
const ask = async (at, key, body) => { const f = path.join(dir, 'body' + ++no); fs.writeFileSync(f, body); return java(at, key, f); };
const make = id => Core.newItem(Core.cleanSpec(good(), T).spec, id, [], T, id);

/** アプリの画面を開く。disk はスマホの中の保存 */
async function open(disk = { file: '', k: '', at: '' }) {
  const dom = new JSDOM(fs.readFileSync(path.join(APP, 'www/index.html'), 'utf8').replace(/<script.*<\/script>/g, ''), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://appassets.androidplatform.net/index.html' }), w = dom.window, d = w.document;
  const errs = [], a = { w, d, disk, errs, away: false, asked: 0 };
  Object.assign(w, { __errs: errs, scrollTo() {} }); w.addEventListener('unhandledrejection', e => errs.push(e.reason)); w.addEventListener('error', e => errs.push(e.error));
  const plain = () => {};
  w.Native = { load: () => disk.file, loadBak: () => '', save: s => { disk.file = s; return true; }, claude: () => 'none', share: plain, copy: plain, paste: plain, await: plain, keepOn: plain, exportFile: plain, importFile: plain, version: () => '1.1',
    paired: () => !!disk.k, pair: (k, at) => { const other = k !== disk.k; Object.assign(disk, { k, at }); return other; },
    ask: (id, body) => { a.asked++; (async () => { const out = a.away ? 'away' : await ask(disk.at, disk.k, body), [head, ...rest] = out.split('\n'), m = /^(\d+) /.exec(head); if (!a.shut) w.App.native('answer', JSON.stringify(m ? { id, status: Number(m[1]), text: rest.join('\n') } : { id, kind: head })); })().catch(e => errs.push(e)); } };
  for (const [f, n] of [['core', 'Core'], ['local', 'Local'], ['parts', 'Parts'], ['merge', 'Merge'], ['sync', 'Sync'], ['app', 'App']]) w.eval(fs.readFileSync(f === 'merge' ? path.join(__dirname, '../web/merge.js') : path.join(APP, 'www', f + '.js'), 'utf8').replace(new RegExp('^var ' + n + ' =', 'm'), 'window.' + n + ' ='));
  if (!d.getElementById('app').firstChild) w.App.init();
  return Object.assign(a, {
    text: () => d.body.textContent, toast: () => d.getElementById('toast').textContent,
    click(t, i = 0) { const b = [...d.querySelectorAll('button')].filter(x => (x.getAttribute('aria-label') || '').includes(t) || x.textContent.includes(t))[i]; if (!b) throw new Error('ボタンがない: ' + t + ' / ' + d.body.textContent.slice(0, 300)); b.click(); return a; },
    see: t => until(() => a.text().includes(t), '「' + t + '」。今は: ' + d.body.textContent.slice(0, 400)), state: () => JSON.parse(disk.file), close() { a.shut = true; w.close(); }
  });
}

test('通信：本物の PC とだけ話し、合言葉は送らない', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' }), { key, at } = (await s.call('POST', '/api/pair', {})).body;
  s.app.store.save({ items: [make('a')] }, s.app.store.rev);
  const [good1, bad, none, cleaned] = await Promise.all([ask('127.0.0.9:9,' + at, key, '{"rev":"","me":"m"}'), ask(at, 'x'.repeat(22), '{"rev":""}'), ask('127.0.0.9:9', key, '{}'),
    java('clean', '192.168.0.5:5316', '10.1.2.3:80', '172.20.0.1:5316', '100.93.1.2:5316', '8.8.8.8:5316', '192.168.0.300:5316', '172.32.0.1:80', '192.168.0.1:99999', 'evil.example:80', '192.168.0.1:80/x', '127.0.0.1:5316')]);
  assert.match(good1, new RegExp('^200 ' + at + '\n')); assert.equal(JSON.parse(good1.split('\n')[1]).state.items[0].spec.title, '駅前で道案内できる私'); assert.equal(bad, 'stranger'); assert.equal(none, 'away');
  assert.deepEqual(cleaned.trim().split(/\r?\n/), ['[192.168.0.5:5316]', '[10.1.2.3:80]', '[172.20.0.1:5316]', '[100.93.1.2:5316]', '[]', '[]', '[]', '[]', '[]', '[]', '[]']);
  // にせの PC と、同期を知らない版の PC
  const http = require('node:http'), heard = [], fake = await new Promise(ok => { const x = http.createServer((q, r) => { heard.push(q.url + JSON.stringify(q.headers)); r.setHeader('Content-Type', 'application/json'); if (q.headers.host.startsWith('127.0.0.4')) { r.statusCode = 404; return r.end('{"code":"none","message":"見つかりません。"}'); } r.end('{"app":"houfu","turn":"aa","proof":"bb"}'); }).listen(0, () => ok(x)); }), p = fake.address().port;
  const [f1, f2] = await Promise.all([ask('127.0.0.3:' + p, key, '{"secret":1}'), ask('127.0.0.4:' + p, key, '{}')]); fake.close();
  assert.equal(f1, 'stranger'); assert.equal(f2, 'old'); assert.equal(heard.length, 2, 'にせものには、記録を送らない'); assert(!heard.join().includes(key)); await s.close();
});

test('画面：つなぐと PC の抱負が入り、どちらで進めても同じになる', async () => {
  const s = await serve({ lan: async () => '127.0.0.2' }), { key, at } = (await s.call('POST', '/api/pair', {})).body, n = x => x.items.find(i => i.id === 'a')?.data.helped.log[T] || 0;
  s.app.store.save({ items: [make('a')] }, s.app.store.rev);
  let a = await open(); await a.see('PCの抱負と同期する'); a.click('PCの抱負と同期する'); await a.see('スマホのアプリとつなぐ'); assert.equal(a.asked, 0, 'つなぐまでは通信しない');
  a.w.App.native('pair', ''); assert.match(a.toast(), /読めませんでした/);
  a.w.App.native('pair', JSON.stringify({ k: key, at })); await a.see('PC（127.0.0.2）'); a.click('やめておく'); assert.equal(a.disk.k, '', 'たずねずにはつながない');
  a.w.App.native('pair', JSON.stringify({ k: key, at })); a.click('つなぐ', [...a.d.querySelectorAll('button')].filter(b => b.textContent.includes('つなぐ')).length - 1);
  await until(() => /1件の抱負がそろいました/.test(a.toast()), 'つながる'); await a.see('駅前で道案内できる私'); await a.see('PCと同期ずみ');
  const plus = () => { const c = [...a.d.querySelectorAll('.card')].find(x => x.querySelector('h2').textContent === '実際に案内'); [...c.querySelectorAll('button')].find(b => ((b.getAttribute('aria-label') || '') + b.textContent).includes('＋1')).click(); };
  a.click('駅前で'); plus(); assert.equal(n(a.state()), 1); await until(() => n(s.app.store.state) === 1 && a.state().sync.sent === null && n(a.state().sync.base) === 1, 'PC に届く');
  const { asked } = a; a.away = true; plus(); await until(() => a.asked > asked, 'つなごうとする'); await sleep(30); const st = JSON.parse(JSON.stringify(s.app.store.state)); st.items[0].data.helped.log[T] += 1; st.items.push(make('c')); assert(s.app.store.save(st, s.app.store.rev, 'pc'));
  a.close(); a = await open(a.disk); await until(() => n(s.app.store.state) === 3 && n(a.state()) === 3, '開き直すと、両方の分がそろう'); assert.deepEqual(a.state().items.map(i => i.id), ['a', 'c']);
  await until(() => a.d.querySelectorAll('.goal').length === 2, '一覧'); a.click('PCと同期'); await a.see('今すぐ同期する');
  await s.call('POST', '/api/phone', { renew: true }); a.click('今すぐ同期する'); await a.see('つなぎ直すには'); assert.equal(a.state().items.length, 2);
  a.click('同期をやめる'); a.click('やめる', [...a.d.querySelectorAll('button')].filter(b => b.textContent.includes('やめる')).length - 1); assert.equal(a.disk.k, ''); assert.equal(a.state().sync, undefined); assert.equal(a.state().items.length, 2);
  assert.deepEqual(a.errs, []); a.close(); await s.close();
});
