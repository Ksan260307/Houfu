/* 画面の移り変わりと保存。Native は Android 側（MainActivity）が用意する橋。ブラウザで試す時は代わりのものを使う */
var App = (function () {
  'use strict';
  var N = window.Native || (function () {                             // ブラウザで試す時用
    return { load: function () { return localStorage.getItem('houfu') || ''; }, loadBak: function () { return ''; }, save: function (s) { localStorage.setItem('houfu', s); return true; },
      claude: function () { return 'none'; }, share: function () {}, copy: function (s) { if (navigator.clipboard) navigator.clipboard.writeText(s); }, paste: function () {}, await: function () {}, keepOn: function () {}, exportFile: function () {}, importFile: function () {}, paired: function () { return false; }, pair: function () { return true; }, ask: function () {}, version: function () { return '試作'; } };
  })();
  var S, root, view = { name: 'home' }, stack = [], drafts = {}, ui = {}, toastT, last = '', fresh = false, sheet = null, stale = false, audio = null, broken = false, paired = false, asks = {}, askNo = 0, synced = 0, trouble = '', syncT;
  var EX = ['英語で道案内できるようになる', '30万円ためる', '週3回体を動かす', '寝る前のスマホをやめる', 'おばあちゃんに毎週電話する', '自分の本を1冊書く'];

  function today() { return Core.ymd(new Date()); }
  function save() { write(); if (paired) { clearTimeout(syncT); syncT = setTimeout(syncNow, 600); } }
  function write() { try { if (!N.save(JSON.stringify({ v: 1, items: S.items, pending: S.pending, sync: paired ? sync.dump() : undefined }))) toast('保存できませんでした。空き容量を見てください'); } catch (e) { toast('保存できませんでした'); } }
  function item(id) { return S.items.filter(function (i) { return i.id === id; })[0]; }
  function toast(s) {
    var t = document.getElementById('toast'); if (!s) return;
    t.textContent = s; t.className = 'show'; clearTimeout(toastT); toastT = setTimeout(function () { t.className = ''; }, 2600);
  }
  function go(v) { stack.push({ v: view, y: window.scrollY || 0 }); view = v; fresh = true; draw(); window.scrollTo(0, 0); }
  function swap(v) { view = v; fresh = true; draw(); window.scrollTo(0, 0); }
  function back() {
    if (sheet) { closeSheet(); return true; }
    if (!stack.length) return false;
    var s = stack.pop(); view = s.v; fresh = false; draw(); window.scrollTo(0, s.y); return true;
  }
  function home() { stack = []; swap({ name: 'home' }); }

  function redraw() { stale = true; settle(); }
  /** 文字を打っている間や小窓が出ている間は、描き直すのを待つ */
  function settle() { var a = document.activeElement; if (stale && !(a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) && !sheet) { stale = false; draw(); } }

  // ───────── PC の「抱負」との同期 ─────────
  var WHY = { away: 'PCにつながりませんでした。記録はこのスマホに残っています。次につながった時に合わせます', stranger: 'PCとのつなぎが切れています。もう一度つないでください', old: 'PCの「抱負」が前の版のままです。一度終わらせて、開き直してください', refused: 'PCがうまく受け取れませんでした。少したってから、もう一度ためします' };
  var sync = Sync.make({ ask: call, state: function () { return S; }, keep: write, changed: function () { awake(); redraw(); }, today: today });
  function call(body) { return new Promise(function (ok, no) { var id = 'q' + (++askNo); asks[id] = { ok: ok, no: no }; N.ask(id, JSON.stringify(body)); }); }
  function answered(r) {
    var q = asks[r.id], said; if (!q) return;
    delete asks[r.id];
    if (r.kind) return q.no({ kind: r.kind });
    try { said = JSON.parse(r.text); } catch (e) { return q.no({ kind: 'refused' }); }
    if (r.status === 200) q.ok(said); else q.no({ kind: r.status === 409 ? 'conflict' : 'refused', data: said });
  }
  /** 終わったら、開いている間は10秒ごとに見に行く。done には困りごと（なければ空）を渡す */
  function syncNow(done) {
    clearTimeout(syncT); if (!paired) return;
    sync.run().then(function () { synced = Date.now(); trouble = ''; }, function (e) { trouble = WHY[e.kind] ? e.kind : 'refused'; if (window.__errs && !e.kind) window.__errs.push(e); }).then(function () {
      var l = document.getElementById('synced'); if (l) l.textContent = syncText();
      if (view.name === 'sync') redraw();
      if (typeof done === 'function') done(trouble);
      clearTimeout(syncT); if (paired) syncT = setTimeout(function again() { if (document.hidden) syncT = setTimeout(again, 5000); else syncNow(); }, trouble ? 30000 : 10000);
    });
  }
  function syncText() {
    var d = new Date(synced);
    return trouble === 'away' ? 'PCにつながったら同期します' : trouble ? 'PCと同期できていません' : synced ? 'PCと同期ずみ（' + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes() + '）' : 'PCと同期しています';
  }
  function wantPair(text) {
    var p; try { p = JSON.parse(text); } catch (e) { return toast('つなぐための情報を読めませんでした。PCの画面からやり直してください'); }
    ask('PCの「抱負」とつなぎますか？', 'PC（' + p.at.split(',')[0].replace(/:.*/, '') + '）の抱負と、このスマホの' + (S.items.length ? S.items.length + '件の' : '') + '抱負を合わせて、どちらでも同じ画面と記録を使えるようにします。自分で始めたのでなければ、やめてください。', 'つなぐ', function () {
      if (N.pair(p.k, p.at)) sync.reset();
      paired = N.paired(); synced = 0; trouble = ''; write(); home();
      syncNow(function (bad) { toast(bad ? WHY[bad] : 'PCとつながりました。' + S.items.length + '件の抱負がそろいました'); });
    });
  }

  // ───────── 下からの小窓 ─────────
  function openSheet(kids, cls) {
    closeSheet();
    sheet = h('div', { 'class': 'veil', onclick: function (e) { if (e.target === sheet) closeSheet(); } }, h('div', { 'class': 'sheet ' + (cls || ''), role: 'dialog', 'aria-modal': 'true' }, kids));
    document.body.appendChild(sheet);
  }
  function closeSheet() { if (sheet) { sheet.parentNode.removeChild(sheet); sheet = null; } }
  function ask(title, text, yes, fn) {
    openSheet([h('h2', {}, title), h('p', {}, text), h('div', { 'class': 'row' }, btn('やめておく', closeSheet, 'soft grow'), btn(yes, function () { closeSheet(); fn(); }, 'main grow'))]);
  }
  function menu(list) { openSheet(list.map(function (m) { return m && btn(m[0], function () { closeSheet(); m[1](); }, 'item' + (m[2] ? ' warn' : '')); })); }

  function field(key, at, tag) {
    at = at || {}; if (at.type === undefined && tag !== 'textarea') at.type = 'text';
    at.value = Core.has(drafts, key) ? drafts[key] : (at.value || ''); at.autocomplete = 'off';
    at.oninput = function (e) { drafts[key] = e.target.value; };
    return h(tag || 'input', at);
  }
  function clear(k) { delete drafts[k]; }

  // ───────── 部品に渡す道具 ─────────
  function kit(it, p) {
    var t = today(), k = it.id + '/' + p.id;
    return {
      item: it, today: t, ui: ui[k] || (ui[k] = {}), toast: toast, save: save, ask: ask, draw: draw, awake: awake, sound: sound,
      field: function (n, at, tag) { return field(it.id + '/' + n, at, tag); }, clear: function (n) { clear(it.id + '/' + n); },
      feed: function (p, m) { return Core.feed(it, p, m, today()); },
      // quiet: 取り消しなど、進んだことにしない操作。day: きょう以外の日
      act: function (fn, msg, quiet, day) { fn(); if (!quiet) it.act[day || t] = (it.act[day || t] || 0) + 1; save(); draw(); if (msg) toast(msg); },
      rescue: function (p, d) { rescue(it, p, d); }
    };
  }
  function card(it, p, i) {
    var body;
    try { body = Parts[p.type](p, it.data[p.id], kit(it, p)); } catch (e) { body = h('p', { 'class': 'cap' }, 'この部品を表示できませんでした。メニューの「部品を並べ替える・直す」から外せます。'); if (window.__errs) window.__errs.push(e); }
    return h('section', { 'class': 'card ' + p.type + (p.w === 'half' ? ' half' : ''), style: fresh ? 'animation-delay:' + Math.min(i * 60, 480) + 'ms' : null }, h('h2', {}, p.title), body);
  }

  // ───────── 画面 ─────────
  function bar1(title, right) { return h('header', { 'class': 'top' }, h('button', { type: 'button', 'class': 'ico', 'aria-label': '戻る', onclick: back }, '‹'), h('b', {}, title || ''), right || h('span', { 'class': 'ico' })); }
  function todos(it) { var t = today(); return it.spec.parts.map(function (p) { return { p: p, t: Core.todo(p, it.data[p.id], t) }; }).filter(function (x) { return x.t; }); }
  function dots(it) {
    var t = today(), i, r = [];
    for (i = 6; i >= 0; i--) { var d = Core.addDays(t, -i); r.push(h('i', { 'class': it.act[d] ? 'on' : '', 'aria-hidden': 'true' })); }
    return h('span', { 'class': 'dots', title: 'この7日間' }, r);
  }
  function left(it) { if (!it.spec.deadline) return ''; var n = Core.diff(today(), it.spec.deadline); return n > 0 ? 'あと' + n + '日' : n === 0 ? '今日が期限' : '期限から' + (-n) + '日'; }

  function syncLine() { return h('button', { type: 'button', id: 'synced', 'class': 'btn link wide', onclick: function () { go({ name: 'sync' }); } }, syncText()); }

  var V = {
    home: function () {
      var d = new Date(), pend = S.pending;
      if (!S.items.length && !pend) return h('main', { 'class': 'welcome' }, h('div', { 'class': 'sun', 'aria-hidden': 'true' }), h('h1', {}, '抱負を書くと、', h('br'), 'かなえる道具ができる。'),
        h('p', {}, 'カード、メーター、タイマー、計算機。あなたの抱負に合う部品をClaudeが選んで、専用の画面に組み立てます。'), wishBox(), examples(),
        h('div', { 'class': 'links' }, btn('PCの抱負と同期する', function () { go({ name: 'sync' }); }, 'link'), btn('バックアップから戻す', function () { N.importFile(); }, 'link')),
        paired && syncLine());
      return h('main', {}, h('header', { 'class': 'hometop' }, h('div', {}, h('small', {}, (d.getMonth() + 1) + '月' + d.getDate() + '日（' + '日月火水木金土'[d.getDay()] + '）'), h('h1', {}, '今日の抱負')), h('button', { type: 'button', 'class': 'ico', 'aria-label': 'メニュー', onclick: homeMenu }, '⋯')),
        pend && h('button', { type: 'button', 'class': 'pend', onclick: function () { go({ name: 'wait' }); } }, h('b', {}, 'Claudeの返事を待っています'), h('span', {}, '「' + (pend.kind === 'new' ? pend.wish : (item(pend.item) || { spec: { title: '' } }).spec.title) + '」')),
        S.items.map(function (it) {
          var t = todos(it), n = t.filter(function (x) { return x.t.done; }).length, next = t.filter(function (x) { return !x.t.done; })[0];
          return h('button', { type: 'button', 'class': 'goal c-' + it.spec.color, onclick: function () { go({ name: 'item', id: it.id }); } }, h('span', { 'class': 'emo', 'aria-hidden': 'true' }, it.spec.emoji),
            h('span', { 'class': 'grow' }, h('b', {}, it.spec.title), h('small', {}, next ? '次は「' + next.t.text + '」' : t.length ? '今日の分はできました' : left(it) || '開いて進める'), dots(it)), t.length > 0 && ring(n, t.length, 52, h('small', {}, n + '/' + t.length)));
        }),
        btn('＋ 新しい抱負', function () { go({ name: 'wish' }); }, 'main wide tall'),
        paired && syncLine());
    },
    wish: function () { return [bar1('新しい抱負'), h('main', {}, h('h1', {}, 'どんなことを', h('br'), 'かなえたい？'), wishBox(), examples())]; },
    ask: function () {
      var qs = Local.questions(view.wish);
      view.a = view.a || {};
      return [bar1(''), h('main', { 'class': 'askv' }, h('p', { 'class': 'quote' }, view.wish), h('h1', {}, 'もう少し教えて'), h('p', { 'class': 'cap' }, 'わかる分だけで大丈夫です。'),
        qs.map(function (q, i) {
          return h('section', { 'class': 'q' }, h('h2', {}, q.q), q.choices.length > 0 && h('div', { 'class': 'chips' }, q.choices.map(function (c) { return btn(c, function () { view.a[i] = view.a[i] === c ? '' : c; clear('ask' + i); draw(); }, 'chip' + (view.a[i] === c ? ' sel' : ''), { 'aria-pressed': view.a[i] === c ? 'true' : 'false' }); })),
            field('ask' + i, { placeholder: q.choices.length ? '自分の言葉で書く' : '例：友だちに自慢できるくらい', maxlength: 200, 'aria-label': q.q }));
        }),
        btn('Claudeに画面を作ってもらう', function () { start({ kind: 'new', item: '', wish: view.wish, answers: answers(qs), ask: '' }); }, 'main wide tall'),
        btn('Claudeを使わずに、簡単な画面を作る', function () { var a = answers(qs); swap({ name: 'preview', spec: Local.build(view.wish, a, today()), wish: view.wish, answers: a, local: true }); }, 'link'))];
    },
    wait: function () {
      var p = S.pending, it;
      if (!p) return V.home();
      it = p.kind === 'fix' ? item(p.item) : null;
      return [bar1('Claudeに頼む'), h('main', { 'class': 'waitv' }, h('p', { 'class': 'quote' }, p.kind === 'new' ? p.wish : p.ask),
        view.fail && h('div', { 'class': 'fail', role: 'alert' }, h('b', {}, view.fail), view.plain && h('p', {}, '届いた文：' + view.plain)),
        view.note && h('p', { 'class': 'say' }, view.note),
        h('ol', { 'class': 'steps' }, h('li', {}, h('b', {}, 'Claudeアプリで送信'), h('span', {}, '頼む文が入力欄に入ります。空のままなら、長押しして貼り付けてください。')), h('li', {}, h('b', {}, '返事をコピー'), h('span', {}, '返事のいちばん下か、黒い枠の角にあるコピーのボタンを押します。')), h('li', {}, h('b', {}, 'このアプリに戻る'), h('span', {}, 'コピーした返事を自動で読み取って、画面を組み立てます。'))),
        btn('Claudeアプリを開く', function () { send(); }, 'main wide tall'),
        btn('コピーした返事を貼り付ける', function () { N.paste(); }, 'soft wide tall'),
        h('div', { 'class': 'links' }, btn('頼む文だけコピー', function () { N.copy(prompt()); toast('コピーしました。Claudeに貼り付けて送ってください'); }, 'link'), btn('ほかのアプリで送る', function () { N.share(prompt()); }, 'link'), btn('返事を手で貼る', function () { pasteSheet(); }, 'link'),
          p.kind === 'new' && btn('Claudeを使わずに作る', function () { swap({ name: 'preview', spec: Local.build(p.wish, p.answers, today()), wish: p.wish, answers: p.answers, local: true }); }, 'link'),
          btn('頼むのをやめる', function () { S.pending = null; N.await(0); save(); if (it) { stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: it.id }); } else home(); }, 'link')))];
    },
    preview: function () {
      var sp = view.spec, it = view.fix ? item(view.fix) : null, ch = it ? Core.changes(it.spec, sp) : null;
      return h('div', { 'class': 'c-' + sp.color }, bar1(it ? '直した画面' : 'できあがり'), h('main', { 'class': 'prev' }, h('div', { 'class': 'hero' }, h('span', { 'class': 'emo big', 'aria-hidden': 'true' }, sp.emoji), h('h1', {}, sp.title), sp.message && h('p', {}, sp.message), sp.deadline && h('small', {}, '期限 ' + sp.deadline.replace(/-0?/g, '/'))),
        ch && h('p', { 'class': 'cap' }, [['足す', ch.add], ['変える', ch.edit], ['外す', ch.gone]].filter(function (x) { return x[1].length; }).map(function (x) { return x[0] + '：' + x[1].join('、'); }).join('　') || '部品の中身は変わっていません。', h('br'), '残す部品の記録はそのまま引き継ぎます。'),
        h('h2', { 'class': 'sec' }, 'この画面に入る道具'),
        sp.parts.map(function (p, i) { return h('div', { 'class': 'pv', style: fresh ? 'animation-delay:' + i * 90 + 'ms' : null }, h('span', { 'aria-hidden': 'true' }, Core.SCHEMA[p.type].icon), h('div', {}, h('b', {}, p.title), h('small', {}, p.why || Core.SCHEMA[p.type].name))); }),
        view.dropped > 0 && h('p', { 'class': 'cap' }, '使えない形の部品が' + view.dropped + '個あったので外しました。'),
        btn(it ? 'この画面に変える' : 'この画面で始める', function () { accept(); }, 'main wide tall'),
        btn(it ? '変えずに戻る' : view.local ? 'Claudeに作ってもらう' : 'Claudeに作り直してもらう', function () {
          if (it) { S.pending = null; N.await(0); save(); stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: it.id }); }
          else start({ kind: 'new', item: '', wish: view.wish, answers: view.answers, ask: '' }, true);
        }, 'link')));
    },
    item: function () {
      var it = item(view.id); if (!it) return V.home();
      var t = todos(it), n = t.filter(function (x) { return x.t.done; }).length, slip = Core.slipping(it, today()), sp = it.spec;
      return h('div', { 'class': 'c-' + sp.color }, bar1('', h('button', { type: 'button', 'class': 'ico', 'aria-label': 'メニュー', onclick: function () { itemMenu(it); } }, '⋯')),
        h('main', {}, h('div', { 'class': 'hero' }, h('span', { 'class': 'emo big', 'aria-hidden': 'true' }, sp.emoji), h('h1', {}, sp.title), sp.message && h('p', {}, sp.message), left(it) && h('small', {}, left(it))),
          slip && slipBox(it, slip),
          !slip && sp.first && !Object.keys(it.act).length && h('p', { 'class': 'first' }, h('small', {}, '最初の一歩'), sp.first),
          t.length > 0 && h('section', { 'class': 'todo' }, ring(n, t.length, 64, h('b', {}, n + '/' + t.length)), h('ul', {}, t.map(function (x) { return h('li', { 'class': x.t.done ? 'on' : '' }, h('i', {}, x.t.done ? '✓' : ''), h('span', {}, x.t.text), x.t.sub && h('small', {}, x.t.sub)); }))),
          h('div', { 'class': 'grid' }, sp.parts.map(function (p, i) { return card(it, p, i); }))));
    },
    fix: function () {
      var it = item(view.id); if (!it) return V.home();
      var f = field('fix' + it.id, { rows: 4, placeholder: '例：カードを旅行の英語に変えて。タイマーはいらない', maxlength: 300, 'aria-label': '直してほしいこと' }, 'textarea');
      var small = it.spec.small[0], ideas = ['今の自分には大きすぎるので、小さくして', 'もっと続けたくなる道具を足して', '中身を新しいものに入れかえて', '毎日使わない部品を減らして'];
      if (small) ideas.unshift('「' + small + '」くらいの大きさにして');
      return h('div', { 'class': 'c-' + it.spec.color }, bar1('Claudeに直してもらう'), h('main', {}, h('h1', {}, 'どこを直す？'), h('p', { 'class': 'cap' }, '今の画面と進みぐあい（数と日数）も一緒に渡します。日記や感想の文は渡しません。'), f,
        h('div', { 'class': 'chips' }, ideas.map(function (s) { return btn(s, function () { drafts['fix' + it.id] = s; draw(); }, 'chip'); })),
        btn('Claudeに頼む', function () { var s = Core.str(f.value, 300); if (!s) return toast('直したいことを書いてください'); clear('fix' + it.id); start({ kind: 'fix', item: it.id, wish: '', answers: [], ask: s }, true); }, 'main wide tall')));
    },
    sync: function () {
      function steps(a) { return h('ol', { 'class': 'steps' }, a.map(function (x) { return h('li', {}, h('b', {}, x[0]), h('span', {}, x[1])); })); }
      var how = steps([['PCの「抱負」を、このスマホのブラウザで開く', 'PCの画面のメニューの「スマホで使う」に出るQRコードを、カメラで読み取ります。'], ['開いた画面で「スマホのアプリとつなぐ」を選ぶ', '右上の「⋯」のメニューにあります。'], ['「アプリを開いてつなぐ」を押す', 'このアプリに戻ります。「つなぐ」を押すと、PCの画面と記録が入ります。']]);
      if (!paired) return [bar1('PCとの同期'), h('main', { 'class': 'waitv' }, h('h1', {}, 'PCの抱負と同期する'), h('p', { 'class': 'cap' }, 'PCで作った画面と記録を、このアプリでも使えるようにします。このスマホの抱負も、PCに入ります。'), how)];
      return [bar1('PCとの同期'), h('main', { 'class': 'waitv' }, h('h1', {}, syncText()), h('p', { 'class': 'cap' }, trouble ? WHY[trouble] + '。' : 'PCと同じWi-Fiにいて、PCで「抱負」が動いている間、ひとりでに同期します。離れている間の記録は、次につながった時に合わせます。'),
        btn('今すぐ同期する', function () { syncNow(function (bad) { toast(bad ? WHY[bad] : '同期しました'); }); }, 'main wide tall'),
        trouble && trouble !== 'refused' && [h('h2', {}, 'つなぎ直すには'), how],
        btn('同期をやめる', function () { ask('同期をやめますか？', '今ある抱負と記録は、このスマホにもPCにも残ります。', 'やめる', function () { N.pair('', ''); paired = false; clearTimeout(syncT); sync.reset(); write(); home(); toast('同期をやめました'); }); }, 'link warn wide'))];
    },
    parts: function () {
      var it = item(view.id); if (!it) return V.home();
      function edit(fn) { return function () { fn(it.spec.parts); save(); draw(); }; }
      return h('div', { 'class': 'c-' + it.spec.color }, bar1('部品を並べ替える・直す'), h('main', {}, it.spec.parts.map(function (p, i) {
        return h('div', { 'class': 'pv' }, h('span', { 'aria-hidden': 'true' }, Core.SCHEMA[p.type].icon), h('div', { 'class': 'grow' }, h('b', {}, p.title), h('div', { 'class': 'tools' }, btn('直す', function () { go({ name: 'edit', id: it.id, part: p.id }); }, 'link'),
          btn('↑', edit(function (a) { a.splice(i - 1, 0, a.splice(i, 1)[0]); }), 'link', { disabled: i === 0, 'aria-label': p.title + 'を上へ' }), btn('↓', edit(function (a) { a.splice(i + 1, 0, a.splice(i, 1)[0]); }), 'link', { disabled: i === it.spec.parts.length - 1, 'aria-label': p.title + 'を下へ' }),
          it.spec.parts.length > 1 && btn('外す', function () { ask('「' + p.title + '」を外しますか？', 'メニューの「前の画面に戻す」で、記録ごと戻せます。', '外す', function () { it.prev = { spec: JSON.parse(JSON.stringify(it.spec)) }; it.spec.parts.splice(i, 1); it.spec.parts.forEach(function (q) { if (q.cfg.feeds === p.id) q.cfg.feeds = ''; }); save(); draw(); }); }, 'link warn'))));
      }), it.spec.parts.length < Core.MAX_PARTS ? btn('＋ 部品を足す', function () { go({ name: 'shelf', id: it.id }); }, 'main wide tall') : h('p', { 'class': 'cap' }, '部品は' + Core.MAX_PARTS + '個までです。')));
    },
    shelf: function () {
      var it = item(view.id); if (!it) return V.home();
      return h('div', { 'class': 'c-' + it.spec.color }, bar1('部品を足す'), h('main', {}, Object.keys(Core.SCHEMA).map(function (k) { var s = Core.SCHEMA[k]; return h('button', { type: 'button', 'class': 'pv', onclick: function () { swap({ name: 'edit', id: it.id, type: k }); } }, h('span', { 'aria-hidden': 'true' }, s.icon), h('div', {}, h('b', {}, s.name), h('small', {}, s.desc.replace(/。?[^。]*中身も書く$/, '')))); })));
    },
    edit: function () {
      var it = item(view.id), p = it && view.part ? it.spec.parts.filter(function (q) { return q.id === view.part; })[0] : null; if (!it || view.part && !p) return V.home();
      var type = p ? p.type : view.type, sc = Core.SCHEMA[type];
      if (!view.form) view.form = { title: p ? p.title : sc.name, cfg: p ? JSON.parse(JSON.stringify(p.cfg)) : Core.fields(sc.cfg, {}, today()), text: {} };
      var F = view.form, targets = it.spec.parts.filter(function (q) { return Core.FEEDABLE[q.type] && q !== p; });
      return h('div', { 'class': 'c-' + it.spec.color }, bar1(p ? '部品を直す' : sc.name), h('main', { 'class': 'form' }, h('label', {}, h('span', {}, '名前'), h('input', { type: 'text', value: F.title, maxlength: 24, oninput: function (e) { F.title = e.target.value; } })),
        Object.keys(sc.cfg).map(function (k) { return input(k, sc.cfg[k], F, targets); }),
        btn(p ? '保存する' : 'この部品を足す', function () { saveEdit(it, p, type, F); }, 'main wide tall')));
    }
  };

  // ───────── 部品の編集欄（SCHEMA から作る） ─────────
  function toText(f, v) {
    if (f.t === 'ls' || f.t === 'ln') return v.join('\n');
    return v.map(function (o) { return Object.keys(f.of).map(function (k) { return f.of[k].t === 'e' ? f.of[k].opts[o[k]] : o[k] === null ? '' : o[k]; }).join('｜').replace(/｜+$/, ''); }).join('\n');
  }
  function fromText(f, s) {
    var rows = String(s).split('\n').map(function (r) { return r.trim(); }).filter(Boolean);
    if (f.t === 'ls' || f.t === 'ln') return rows;
    return rows.map(function (r) {
      var c = r.split(/[｜|]/), o = {};
      Object.keys(f.of).forEach(function (k, i) {
        var v = (c[i] || '').trim(), g = f.of[k], m;
        if (g.t === 'e') { for (m in g.opts) if (g.opts[m] === v.charAt(0)) v = m; }
        if (g.t === 'd') v = v.replace(/\//g, '-').replace(/-(\d)(?=-|$)/g, '-0$1');
        if (v !== '') o[k] = v;
      });
      return o;
    });
  }
  function input(k, f, F, targets) {
    var v = F.cfg[k], hint = '';
    if (f.t === 'e' || f.feeds) {
      var opts = f.feeds ? [['', 'なし']].concat(targets.map(function (q) { return [q.id, q.title]; })) : Object.keys(f.opts).map(function (o) { return [o, f.opts[o]]; });
      if (f.feeds && !targets.length) return null;
      return h('div', { 'class': 'lab' }, h('span', {}, f.label), h('div', { 'class': 'chips' }, opts.map(function (o) { return btn(o[1], function () { F.cfg[k] = o[0]; draw(); }, 'chip' + (v === o[0] ? ' sel' : ''), { 'aria-pressed': v === o[0] ? 'true' : 'false' }); })));
    }
    if (f.t === 'ls' || f.t === 'lo' || f.t === 'ln') {
      if (F.text[k] === undefined) F.text[k] = toText(f, v);
      if (f.t === 'lo') hint = '1行に「' + Object.keys(f.of).map(function (q) { return f.of[q].label || { key: '英字の名前', label: '見出し', unit: '単位', def: '初めの数', expr: '計算式', digits: '小数のけた' }[q] || q; }).join('｜') + '」';
      return h('label', {}, h('span', {}, f.label.replace(/（.*/, '')), h('textarea', { rows: Math.min(10, Math.max(4, F.text[k].split('\n').length + 1)), value: F.text[k], oninput: function (e) { F.text[k] = e.target.value; } }), h('small', {}, hint || '1行に1つ'));
    }
    return h('label', {}, h('span', {}, f.label), h('input', { type: f.t === 'd' ? 'date' : 'text', inputmode: f.t === 'n' ? 'decimal' : null, value: v === null ? '' : String(v), maxlength: f.t === 's' ? f.max : null, oninput: function (e) { F.cfg[k] = e.target.value; } }));
  }
  function saveEdit(it, p, type, F) {
    var sc = Core.SCHEMA[type], cfg = {}, k, used = {}, c, t = today();
    for (k in sc.cfg) cfg[k] = F.text[k] !== undefined ? fromText(sc.cfg[k], F.text[k]) : F.cfg[k];
    it.spec.parts.forEach(function (q) { if (q !== p) used[q.id] = 1; });
    // 消した部品の記録（data）に同じ id が残っている時も、新しい部品には別の id を付ける
    if (!p) for (k in it.data) used[k] = 1;
    c = Core.cleanPart({ id: p ? p.id : type, type: type, title: F.title, why: p ? p.why : '', w: p ? p.w : 'full', cfg: cfg }, used, t);
    if (!c) return toast(type === 'calc' ? '計算式を読めませんでした。書き方を見直してください' : '中身を1つ以上書いてください');
    if (type === 'calc' && (F.text.outputs || '').split('\n').filter(function (r) { return r.trim(); }).length > c.cfg.outputs.length) return toast('読めない計算式があります。書き方を見直してください');
    if (type === 'quit' && p && c.cfg.since !== p.cfg.since) it.data[p.id].since = '';
    if (p) { it.spec.parts[it.spec.parts.indexOf(p)] = c; } else { it.spec.parts.push(c); it.data[c.id] = Core.blank(type, t); }
    save(); toast(p ? '直しました' : '足しました'); back();
  }

  // ───────── 抱負を書くところ ─────────
  function wishBox() {
    var f = field('wish', { rows: 2, placeholder: '例：英語で道案内できるようになる', maxlength: 200, 'aria-label': '抱負' }, 'textarea');
    return h('div', { 'class': 'wish' }, f, btn('次へ', function () { var s = Core.str(f.value, 200).replace(/\s*\n\s*/g, ' '); if (!s) return toast('抱負をひとこと書いてください'); clear('wish'); [0, 1, 2].forEach(function (i) { clear('ask' + i); }); go({ name: 'ask', wish: s }); }, 'main wide tall'));
  }
  function examples() { return h('div', { 'class': 'chips' }, EX.map(function (s) { return btn(s, function () { drafts.wish = s; draw(); }, 'chip'); })); }
  function answers(qs) { return qs.map(function (q, i) { return { q: q.q, a: Core.str(drafts['ask' + i], 200) || view.a[i] || '' }; }).filter(function (x) { return x.a; }); }

  // ───────── Claudeアプリとのやりとり ─────────
  function prompt() { var p = S.pending, it = item(p.item); return p.kind === 'new' ? Core.screenPrompt(p.wish, p.answers, today()) : Core.fixPrompt(it, p.ask, today()); }
  function start(p, sw) { S.pending = p; save(); (sw ? swap : go)({ name: 'wait' }); send(); }
  function send() {
    N.await(1);                                                    // これより後にコピーされた返事だけを自動で読む
    var r = N.claude(prompt());
    view.fail = ''; view.plain = '';
    if (r === 'copied') view.note = '頼む文をコピーしてClaudeアプリを開きました。入力欄に貼り付けて送ってください。';
    else if (r === 'none') view.fail = 'Claudeアプリを開けませんでした。下の「頼む文だけコピー」か「ほかのアプリで送る」を使ってください。';
    draw();
  }
  function receive(text, how) {
    var p = S.pending, r;
    text = String(text || '');
    if (/あなたは、新年の抱負を実現するための専用画面を設計する人です/.test(text.slice(0, 400))) { if (how !== 'auto') failed('これはClaudeに送る文です。Claudeの返事のほうをコピーしてください。'); return false; }
    try { r = Core.readSpec(text, today()); } catch (e) {
      if (how === 'auto' && e.plain !== undefined) return false;      // 関係のないコピーは黙って見送る
      failed(text ? e.message : 'コピーされた文がありません。Claudeの返事をコピーしてから、もう一度押してください。', e.plain); return false;
    }
    closeSheet(); N.await(0);
    var v = { name: 'preview', spec: r.spec, dropped: r.dropped };
    if (p && p.kind === 'fix' && item(p.item)) v.fix = p.item; else { v.wish = p && p.kind === 'new' ? p.wish : r.spec.title; v.answers = p && p.kind === 'new' ? p.answers : []; }
    stack = [{ v: { name: 'home' }, y: 0 }];
    swap(v); return true;
  }
  function failed(msg, plain) {
    if (!S.pending) { toast(msg); return; }
    if (view.name !== 'wait') { stack = [{ v: { name: 'home' }, y: 0 }]; view = { name: 'wait' }; }
    closeSheet(); view.fail = msg; view.plain = plain || ''; draw(); window.scrollTo(0, 0);
  }
  function pasteSheet() {
    var t = h('textarea', { rows: 8, placeholder: 'Claudeの返事を貼り付け', 'aria-label': 'Claudeの返事' });
    openSheet([h('h2', {}, '返事を貼る'), t, h('div', { 'class': 'row' }, btn('閉じる', closeSheet, 'soft'), btn('組み立てる', function () { receive(t.value); }, 'main grow'))]);
  }
  function accept() {
    var it, t = today();
    if (view.fix && item(view.fix)) { it = item(view.fix); Core.applySpec(it, view.spec, t); it.snooze = Core.addDays(t, 4); }
    else { var id = 'i' + Date.now().toString(36); while (item(id)) id += 'x'; it = Core.newItem(view.spec, view.wish, view.answers, t, id); S.items.unshift(it); }
    S.pending = null; N.await(0); save(); stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: it.id });
  }

  // ───────── つまずいた時 ─────────
  function slipBox(it, s) {
    var can = it.spec.parts.map(function (p) { return { p: p, s: Core.shrink(p) }; }).filter(function (x) { return x.s; });
    function later(n) { it.snooze = Core.addDays(today(), n); save(); draw(); }
    return h('section', { 'class': 'slip' }, h('b', {}, s.kind === 'gap' ? s.days + '日ぶりですね。小さくして続けませんか？' : '今週は少し大変そうですね。やり方を変えてみませんか？'), it.spec.small[0] && h('p', {}, 'たとえば「' + it.spec.small[0] + '」'),
      can.length > 0 && btn('目標を半分にする', function () {
        openSheet([h('h2', {}, '半分にします'), h('ul', { 'class': 'note' }, can.map(function (x) { return h('li', {}, x.p.title + '：' + x.s.text); })), h('div', { 'class': 'row' }, btn('やめておく', closeSheet, 'soft grow'), btn('半分にする', function () { closeSheet(); it.prev = { spec: JSON.parse(JSON.stringify(it.spec)) }; can.forEach(function (x) { x.p.cfg = x.s.cfg; }); later(7); toast('小さくしました。元にはメニューから戻せます'); }, 'main grow'))]);
      }, 'main wide'),
      btn('Claudeに相談して直す', function () { drafts['fix' + it.id] = s.kind === 'gap' ? s.days + '日あいてしまった。無理なく続けられる大きさに小さくして' : '何度もやり直している。乗りこえやすいやり方に変えて'; go({ name: 'fix', id: it.id }); }, 'soft wide'), btn('このままで大丈夫', function () { later(7); }, 'link'));
  }
  function rescue(it, p, d) {
    var act = seedPick(p.cfg.actions), say = h('p', { 'class': 'say' }, act), n = h('b', {}, '吸う'), k = 0, tm = setInterval(function () { if (!n.isConnected) return clearInterval(tm); k = (k + 1) % 12; n.textContent = k < 4 ? '吸う' : k < 6 ? '止める' : '吐く'; }, 1000);
    openSheet([h('div', { 'class': 'breath' }, h('i', {}), n), h('p', { 'class': 'cap mid' }, 'したくなる気持ちは、少し待つと弱まることが多いです。'), p.cfg.reason && h('p', { 'class': 'ask mid' }, p.cfg.reason), h('h2', {}, '代わりに'), say, h('div', { 'class': 'row' }, btn('別の案', function () { act = seedPick(p.cfg.actions, act); say.textContent = act; }, 'soft grow'), btn('乗りこえた', function () { closeSheet(); var t = today(); d.wins[t] = (d.wins[t] || 0) + 1; it.act[t] = (it.act[t] || 0) + 1; save(); draw(); toast('1回乗りこえました'); }, 'main grow'))], 'c-' + it.spec.color);
  }

  // ───────── メニュー ─────────
  function itemMenu(it) {
    menu([['Claudeに直してもらう', function () { go({ name: 'fix', id: it.id }); }], ['部品を並べ替える・直す', function () { go({ name: 'parts', id: it.id }); }], ['名前と期限を変える', function () { rename(it); }],
      it.prev && ['前の画面に戻す', function () { ask('前の画面に戻しますか？', '記録はどちらの画面の分も残ります。', '戻す', function () { var a = it.spec; it.spec = it.prev.spec; it.prev = { spec: a }; save(); draw(); toast('戻しました'); }); }],
      ['この抱負を消す', function () { ask('「' + it.spec.title + '」を消しますか？', 'これまでの記録も全部消えます。元に戻せません。', '消す', function () { S.items.splice(S.items.indexOf(it), 1); if (S.pending && S.pending.item === it.id) { S.pending = null; N.await(0); } save(); home(); }); }, true]]);
  }
  function rename(it) {
    var a = h('input', { type: 'text', value: it.spec.title, maxlength: 24 }), b = h('input', { type: 'date', value: it.spec.deadline }), col = it.spec.color, box = h('div', { 'class': 'chips' });
    function paint() { box.textContent = ''; Object.keys(Core.COLORS).forEach(function (c) { box.appendChild(btn(Core.COLORS[c], function () { col = c; paint(); }, 'chip c-' + c + (c === col ? ' sel' : ''), { 'aria-pressed': c === col ? 'true' : 'false' })); }); }
    paint();
    openSheet([h('div', { 'class': 'form' }, h('label', {}, h('span', {}, '名前'), a), h('label', {}, h('span', {}, '期限（なくてもよい）'), b), h('div', { 'class': 'lab' }, h('span', {}, '色'), box)), h('div', { 'class': 'row' }, btn('閉じる', closeSheet, 'soft'), btn('保存する', function () { var s = Core.str(a.value, 24); if (!s) return toast('名前を書いてください'); it.spec.title = s; it.spec.deadline = Core.isYmd(b.value) ? b.value : ''; it.spec.color = col; closeSheet(); save(); draw(); }, 'main grow'))]);
  }
  function homeMenu() {
    menu([['PCの抱負と同期する', function () { go({ name: 'sync' }); }], ['バックアップを書き出す', function () { N.exportFile('抱負バックアップ-' + today() + '.json', JSON.stringify(S)); }], ['バックアップから戻す', function () { N.importFile(); }], ['このアプリについて', function () {
      openSheet([h('h2', {}, '抱負 ' + N.version()), h('ul', { 'class': 'note' }, h('li', {}, '記録はこのスマホの中に保存します。アプリを消すと記録も消えるので、PCと同期するか、時々バックアップを書き出してください。'), h('li', {}, '通信するのは、つないだPCの「抱負」とだけです。Claudeに頼む時は、頼む文をClaudeアプリに渡します。'), h('li', {}, '返事を待っている間にこのアプリへ戻ると、頼んだ後にコピーされた文だけを読み取ります。'), h('li', {}, '体やお金の大事な判断は、専門の人に確かめてください。')), btn('閉じる', closeSheet, 'soft wide')]);
    }]]);
  }
  function restore(text) {
    var s;
    try { s = Core.cleanState(JSON.parse(text), today()); } catch (e) { return toast('このファイルは抱負のバックアップではないようです'); }
    if (!s.items.length) return toast('バックアップに抱負が入っていませんでした');
    function put() { S = s; S.pending = null; N.await(0); save(); home(); toast(s.items.length + '件の抱負を戻しました'); }
    if (S.items.length) ask('バックアップに入れ替えますか？', '今ある' + S.items.length + '件は消えて、バックアップの' + s.items.length + '件になります。' + (paired ? '同期しているPCも同じになります。' : ''), '入れ替える', put); else put();
  }

  // ───────── タイマー ─────────
  function timers(fn) { S.items.forEach(function (it) { it.spec.parts.forEach(function (p) { if (p.type === 'timer' && it.data[p.id].end > 0) fn(it, p, it.data[p.id]); }); }); }
  function awake() { var on = false; timers(function () { on = true; }); N.keepOn(on); }
  function sound() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { /* 音なしで続ける */ } }
  function beep() {
    try { [0, 0.35, 0.7].forEach(function (t) { var o = audio.createOscillator(), g = audio.createGain(), n = audio.currentTime + t; o.frequency.value = 880; g.gain.setValueAtTime(0.2, n); g.gain.exponentialRampToValueAtTime(0.001, n + 0.3); o.connect(g); g.connect(audio.destination); o.start(n); o.stop(n + 0.3); }); } catch (e) { /* 音なし */ }
  }
  function tick() {
    var t = today(), hit = false;
    timers(function (it, p, d) {
      if (Date.now() >= d.end) {
        var day = Core.ymd(new Date(d.end)); d.log[day] = Core.tidy((d.log[day] || 0) + d.len); it.act[day] = (it.act[day] || 0) + 1; Core.feed(it, p, d.len, day);
        d.end = 0; d.left = 0; hit = true; toast(p.title + '、' + d.len + '分できました');
      } else { var e = document.querySelector('[data-timer="' + p.id + '"]'); if (e && view.name === 'item' && view.id === it.id) e.textContent = clock(d.end - Date.now()); }
    });
    if (hit) { beep(); save(); awake(); }
    // 日付が変わった時やタイマーが終わった時に描き直す。文字を打っている間は、打ち終わるまで待つ
    if (hit || t !== last) stale = true;
    last = t;
    settle();
  }

  // ───────── 描く ─────────
  function draw() {
    var y = window.scrollY || 0, v = V[view.name]();
    root.textContent = ''; add(root, v); root.className = 'v-' + view.name + (fresh ? ' fresh' : '');
    if (!fresh) window.scrollTo(0, y);
    fresh = false;
  }
  function init() {
    root = document.getElementById('app'); last = today();
    var a = '', b = '', raw; S = null; paired = N.paired();
    function read(s) { raw = JSON.parse(s); S = Core.cleanState(raw, last); sync.load(raw.sync); }
    try { a = N.load(); if (a) read(a); } catch (e) { broken = true; }
    if (!S && broken) { try { b = N.loadBak(); if (b) read(b); } catch (e2) { /* 下で空から始める */ } }
    var saved = !!S; S = S || Core.empty();
    view = { name: 'home' }; fresh = true; draw(); awake(); N.await(S.pending ? 2 : 0);
    if (broken) toast(saved ? '保存データが壊れていたので、1つ前の保存から戻しました' : '保存データを読めませんでした。空の状態から始めます');
    setInterval(tick, 500); syncNow();
  }
  function native(ev, text) {
    if (ev === 'paste') receive(text); else if (ev === 'auto') { if (S.pending) receive(text, 'auto'); } else if (ev === 'shared') receive(text); else if (ev === 'import') restore(text); else if (ev === 'toast') toast(text); else if (ev === 'resume') { tick(); syncNow(); } else if (ev === 'pair') wantPair(text); else if (ev === 'answer') answered(JSON.parse(text));
  }
  return { init: init, back: back, native: native };
})();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', App.init); else App.init();
