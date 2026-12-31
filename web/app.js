/* 画面の移り変わりと保存。記録は PC のサーバーに預け、画面づくりもサーバーを通して Claude に頼む */
var App = (function () {
  'use strict';
  var ME = Math.random().toString(36).slice(2) + Date.now().toString(36);  // この画面の名札。だれの保存かをサーバーが見分ける
  var S, base = null, tries = [], turn = 0, rev = '', dirty = false, saving = false, waiting = [], job = null, jobNo = 0, starting = false, quit = false, claude = null, local = false, version = '';
  var root, view = { name: 'home' }, stack = [], drafts = {}, ui = {}, toastT, last = '', fresh = false, sheet = null, stale = false, audio = null, syncT;
  var EX = ['英語で道案内できるようになる', '30万円ためる', '週3回体を動かす', '寝る前のスマホをやめる', 'おばあちゃんに毎週電話する', '自分の本を1冊書く'];

  function today() { return Core.ymd(new Date()); }
  // ───────── PC に預ける ─────────
  function save() { dirty = true; push(); }
  function push() {
    if (saving || !dirty) return;
    saving = true; dirty = false;
    var now = { no: String(++turn), state: Merge.copy(S) };
    tries = tries.slice(-20).concat(now);                            // 返事だけ届かなかった時に、どこまで保存されたかを見分ける
    Link.call('PUT', 'state', { state: now.state, rev: rev, by: ME, no: now.no }).then(function (r) { saving = false; tries = []; base = now.state; rev = r.rev; net(''); if (dirty) push(); else flush(); }, function (e) {
      saving = false;
      if (e.code === 'conflict') {                                   // ほかの画面で先に変わっていた。両方の分を合わせて、もう一度預ける
        tries.forEach(function (x) { if (x.no === e.data.got) base = x.state; });
        tries = []; adopt(e.data); save(); return;
      }
      dirty = true; net(e.message + '。つながったら保存します'); setTimeout(push, 3000);
    });
  }
  function flush() { var w = waiting; waiting = []; w.forEach(function (fn) { fn(); }); }
  function whenSaved(fn) { if (saving || dirty) waiting.push(fn); else fn(); }
  function net(s) { var e = document.getElementById('net'); e.textContent = s; e.className = s ? 'show' : ''; }
  function typing() { var a = document.activeElement; return !!sheet || !!(a && /^(INPUT|TEXTAREA)$/.test(a.tagName)); }
  function redraw() { if (typing()) stale = true; else draw(); }
  function adopt(r) {
    take(r); setJob(r.job); redraw();
  }
  /** サーバーの中身を取り入れる。手元でまだ預けていない分は残す */
  function take(r) {
    if (r.state) { var t = Core.cleanState(r.state, today()); Merge.into(S, Merge.states(base, S, t, today())); base = t; awake(); }
    rev = r.rev;
  }
  /** ほかの画面（スマホと PC）での変更と、画面づくりの進みぐあいを見に行く */
  function sync() {
    clearTimeout(syncT);
    var at = rev, no = jobNo;
    Link.call('GET', 'sync?rev=' + rev).then(function (r) {
      if (!dirty && !saving) { net(''); if (r.state && at === rev) { take(r); redraw(); } }
      if (no === jobNo) setJob(r.job);                              // 待っている間に頼んだりやめたりしていたら、古い知らせ
    }, function (e) { net(e.message); }).then(function () { syncT = setTimeout(sync, busy() ? 700 : document.hidden ? 30000 : 5000); });
  }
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

  var V = {
    home: function () {
      var d = new Date(), j = job;
      if (!S.items.length && !j) return h('main', { 'class': 'welcome' }, h('div', { 'class': 'sun', 'aria-hidden': 'true' }), h('h1', {}, '抱負を書くと、', h('br'), 'かなえる道具ができる。'),
        h('p', {}, 'カード、メーター、タイマー、計算機。あなたの抱負に合う部品をClaudeが選んで、専用の画面に組み立てます。'), wishBox(), examples(), claudeLine(),
        h('div', { 'class': 'links' }, btn('バックアップから戻す', pickBackup, 'link'), /Android/.test(navigator.userAgent) && btn('スマホのアプリとつなぐ', function () { go({ name: 'pair' }); }, 'link'), local && btn('スマホで使う', function () { go({ name: 'phone' }); }, 'link')));
      return h('main', {}, h('header', { 'class': 'hometop' }, h('div', {}, h('small', {}, (d.getMonth() + 1) + '月' + d.getDate() + '日（' + '日月火水木金土'[d.getDay()] + '）'), h('h1', {}, '今日の抱負')), h('button', { type: 'button', 'class': 'ico', 'aria-label': 'メニュー', onclick: homeMenu }, '⋯')),
        j && h('button', { type: 'button', 'class': 'pend' + (busy() ? ' busy' : ''), onclick: function () { if (j.step === 'done') showJob(); else go({ name: 'wait' }); } }, h('b', {}, j.step === 'done' ? '画面ができました。見てみる' : j.step === 'failed' ? '画面を作れませんでした' : 'Claudeが画面を作っています'), h('span', {}, '「' + (j.order.ask || j.order.wish) + '」')),
        S.items.map(function (it) {
          var t = todos(it), n = t.filter(function (x) { return x.t.done; }).length, next = t.filter(function (x) { return !x.t.done; })[0];
          return h('button', { type: 'button', 'class': 'goal c-' + it.spec.color, onclick: function () { go({ name: 'item', id: it.id }); } }, h('span', { 'class': 'emo', 'aria-hidden': 'true' }, it.spec.emoji),
            h('span', { 'class': 'grow' }, h('b', {}, it.spec.title), h('small', {}, next ? '次は「' + next.t.text + '」' : t.length ? '今日の分はできました' : left(it) || '開いて進める'), dots(it)), t.length > 0 && ring(n, t.length, 52, h('small', {}, n + '/' + t.length)));
        }),
        btn('＋ 新しい抱負', function () { go({ name: 'wish' }); }, 'main wide tall'));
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
        claudeLine(),
        btn('Claudeに画面を作ってもらう', function () { start({ kind: 'new', wish: view.wish, answers: answers(qs) }); }, 'main wide tall'),
        btn('Claudeを使わずに、簡単な画面を作る', function () { var a = answers(qs); swap({ name: 'preview', spec: Local.build(view.wish, a, today()), wish: view.wish, answers: a, local: true }); }, 'link'))];
    },
    wait: function () {
      var j = job, o, w, step, seen;
      if (!j) return V.home();
      o = j.order; seen = j.seen || { parts: [] };
      w = h('p', { 'class': 'quote' }, o.ask || o.wish);
      if (j.step === 'done') return [bar1('画面づくり'), h('main', { 'class': 'waitv' }, w, h('h1', {}, '画面ができました'), btn('見てみる', showJob, 'main wide tall'))];
      if (j.step === 'failed') return [bar1('画面づくり'), h('main', { 'class': 'waitv' }, w, h('div', { 'class': 'fail', role: 'alert' }, h('b', {}, '画面を作れませんでした'), h('p', {}, j.error.message)),
        /^(login|missing)$/.test(j.error.code) ? btn('Claudeとつなぐ', function () { go({ name: 'connect', then: o }); }, 'main wide tall') : btn('もう一度ためす', function () { start(o, true); }, 'main wide tall'),
        o.base ? btn('前の案に戻る', quitJob, 'soft wide tall')
          : !o.item && btn('Claudeを使わずに、簡単な画面を作る', function () { leave(); swap({ name: 'preview', spec: Local.build(o.wish, o.answers, today()), wish: o.wish, answers: o.answers, local: true }); }, 'soft wide tall'),
        !o.base && btn('やめる', quitJob, 'link wide'))];
      step = { think: 0, write: 1, check: 2, repair: 2 }[j.step];
      return h('div', { 'class': seen.color ? 'c-' + seen.color : '' }, bar1('画面づくり'), h('main', { 'class': 'waitv' }, w,
        h('h1', { 'aria-live': 'polite' }, seen.title ? (seen.emoji ? seen.emoji + ' ' : '') + seen.title : o.ask ? '画面を直しています' : 'あなたの画面を考えています'),
        h('ol', { 'class': 'phases' }, ['道具を選ぶ', '中身を書く', j.step === 'repair' ? '合わない所を直す' : '点検する'].map(function (s, i) { return h('li', { 'class': i < step ? 'on' : i === step ? 'now' : '', 'aria-current': i === step ? 'step' : null }, s); })),
        seen.parts.map(function (p, i) { return h('div', { 'class': 'pv' + (i >= (view.shown || 0) ? ' new' : '') }, h('span', { 'aria-hidden': 'true' }, Core.SCHEMA[p.type].icon), h('div', {}, h('b', {}, p.title), h('small', {}, Core.SCHEMA[p.type].name))); }),
        j.step !== 'check' && h('div', { 'class': 'pv ghost', 'aria-hidden': 'true' }, h('i', {}), h('div', { 'class': 'grow' }, h('i', {}), h('i', {}))),
        h('p', { 'class': 'cap mid' }, h('span', { 'data-seconds': '' }, String(j.seconds || 0)), '秒たちました。30秒ほどでできます。', h('br'), 'この画面を閉じても、続きは進みます。'),
        btn('やめる', quitJob, 'link wide')));
    },
    preview: function () {
      var sp = view.spec, it = view.fix ? item(view.fix) : null, ch = it ? Core.changes(it.spec, sp) : null, t = today(), show, f;
      // 本物の部品で見せる。直した画面なら、これまでの記録も入った形で
      if (it) { show = JSON.parse(JSON.stringify(it)); Core.applySpec(show, JSON.parse(JSON.stringify(sp)), t); } else show = Core.newItem(sp, view.wish, [], t, 'preview');
      f = field('refine', { rows: 2, placeholder: '例：カードを旅行の英語に変えて', maxlength: 300, 'aria-label': '変えてほしいこと' }, 'textarea');
      return h('div', { 'class': 'c-' + sp.color }, bar1(it ? '直した画面' : 'できあがり'), h('main', { 'class': 'prev' }, h('div', { 'class': 'hero' }, h('span', { 'class': 'emo big', 'aria-hidden': 'true' }, sp.emoji), h('h1', {}, sp.title), sp.message && h('p', {}, sp.message), sp.deadline && h('small', {}, '期限 ' + sp.deadline.replace(/-0?/g, '/'))),
        ch && h('p', { 'class': 'say' }, [['足す', ch.add], ['変える', ch.edit], ['外す', ch.gone]].filter(function (x) { return x[1].length; }).map(function (x) { return h('span', { 'class': 'nb' }, x[0] + '：' + x[1].join('、') + '　'); }), ch.add.length + ch.edit.length + ch.gone.length ? h('br') : '部品の中身は変わっていません。', '残す部品の記録は、そのまま引き継ぎます。'),
        view.dropped > 0 && h('p', { 'class': 'cap' }, '使えない形の部品が' + view.dropped + '個あったので外しました。'),
        h('div', { 'class': 'grid' }, show.spec.parts.map(function (p, i) { return h('div', { 'class': 'slot' + (p.w === 'half' ? ' half' : '') }, p.why && h('p', { 'class': 'cap' }, Core.SCHEMA[p.type].icon + ' ' + p.why), h('div', { inert: true }, card(show, p, i))); })),
        !view.local && h('section', { 'class': 'refine' }, h('h2', {}, '変えたい所はありますか？'), f, btn('Claudeに直してもらう', function () {
          var s = Core.str(f.value, 300); if (!s) return toast('変えたいことを書いてください');
          clear('refine'); start({ kind: it ? 'fix' : 'new', item: view.fix || '', wish: view.wish, answers: view.answers, ask: s, base: sp }, true);
        }, 'soft wide')),
        btn(it ? '変えずに戻る' : view.local ? 'Claudeに作ってもらう' : 'はじめから作り直してもらう', function () {
          if (it) { leave(); stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: it.id }); }
          else start({ kind: 'new', wish: view.wish, answers: view.answers }, true);
        }, 'link wide'),
        h('div', { 'class': 'stick' }, btn(it ? 'この画面に変える' : 'この画面で始める', accept, 'main wide tall'))));
    },
    connect: function () {
      var c = claude, back1 = view.then, body;
      function steps(a) { return h('ol', { 'class': 'steps' }, a.map(function (x) { return h('li', {}, h('b', {}, x[0]), h('span', {}, x[1])); })); }
      if (!c) body = [h('h1', {}, 'Claudeを確かめています')];
      else if (!c.found) body = [h('h1', {}, 'Claude Codeを', h('br'), '入れてください'), h('p', { 'class': 'lead' }, '画面づくりは、' + (local ? 'この' : '') + 'PCのClaude Codeに頼みます。まだ見つかりませんでした。'),
        steps([[h('a', { href: 'https://claude.com/download', target: '_blank', rel: 'noopener noreferrer' }, 'Claudeのデスクトップアプリを入れる'), 'すでに入っていれば、次へ進んでください。'], ['アプリでログインして、「Code」を一度開く', 'Claude Codeが使えるようになります。'], ['ここに戻る', '見つかると、自動で先へ進みます。']]),
        btn('もう一度確かめる', function () { checkClaude(true); toast('確かめています'); }, 'main wide tall')];
      else if (!c.loggedIn) body = [h('h1', {}, 'Claudeにログイン'), h('p', { 'class': 'lead' }, 'ProやMaxなどのプランでそのまま使えます。APIキーはいりません。パスワードは、このアプリには渡りません。'),
        local ? steps([['下のボタンを押す', 'このPCに黒い窓が開き、続けてブラウザが開きます。'], ['ブラウザで許可する', 'Claudeの画面で、いつものアカウントを選びます。'], ['ここに戻る', 'ログインできると、自動で先へ進みます。']]) : h('p', { 'class': 'say' }, 'ログインはPCで行います。PCの「抱負」の画面で、メニューの「Claudeとのつなぎ」を開いてください。'),
        view.note && h('p', { 'class': 'say', role: 'status' }, view.note),
        local && btn(view.opened ? 'ログインの窓をもう一度開く' : 'ログインの窓を開く', login, 'main wide tall')];
      else body = [h('h1', {}, 'Claudeとつながっています'), h('p', { 'class': 'lead' }, c.billed ? 'APIの料金がかかるログインです。プランで使うには、下からログインし直してください。' : (c.plan ? 'Claude ' + c.plan + 'プランで' : 'あなたのプランで') + '画面を作ります。追加の料金はかかりません。1回の画面づくりで、プランの利用枠を少し使います。'),
        view.note && h('p', { 'class': 'say', role: 'status' }, view.note),
        back1 ? btn('画面づくりを続ける', function () { start(back1, true); }, 'main wide tall') : btn('戻る', goBack, 'main wide tall'),
        local && btn('別のアカウントでログインし直す', login, 'link wide')];
      return [bar1('Claudeとのつなぎ'), h('main', { 'class': 'waitv' }, body)];
    },
    pair: function () {
      var p = view.data;
      if (!p) { Link.call('POST', 'pair', {}).then(function (r) { view.data = r; draw(); }, function (e) { view.data = { error: e.code === 'none' ? 'PCの「抱負」が前の版のままです。一度終わらせて、開き直してください。' : e.message + '。' }; draw(); }); return [bar1('アプリとつなぐ'), h('main', { 'class': 'waitv' })]; }
      return [bar1('アプリとつなぐ'), h('main', { 'class': 'waitv' }, h('h1', {}, 'アプリと同期する'),
        p.at ? [h('p', { 'class': 'lead' }, 'スマホに入れた「抱負」アプリでも、PCと同じ画面と記録を使えるようにします。'),
          h('a', { 'class': 'btn main wide tall', href: 'houfu://pair?k=' + p.key + '&at=' + [p.at].concat(/^(127\.|localhost)/.test(location.host) || location.host === p.at ? [] : location.host).join(',') }, 'アプリを開いてつなぐ'),
          h('ul', { 'class': 'note' }, h('li', {}, 'アプリは1.1以上が要ります。押しても開かない時は、先にアプリを入れてください。'), h('li', {}, '同期するのは、PCと同じWi-Fiにいて、PCで「抱負」が動いている間です。離れている間の記録は、次につながった時に合わせます。'))]
          : h('div', { 'class': 'fail', role: 'alert' }, h('b', {}, p.error || 'つなげませんでした。')))];
    },
    phone: function () {
      var p = view.data;
      function set(b, msg) { Link.call('POST', 'phone', b).then(function (r) { view.data = r; draw(); if (msg) toast(msg); }, function (e) { toast(e.message); }); }
      if (!p) { Link.call('GET', 'phone').then(function (r) { if (view.name === 'phone') { view.data = r; draw(); } }, function (e) { toast(e.message); }); return [bar1('スマホで使う'), h('main', { 'class': 'waitv' })]; }
      return [bar1('スマホで使う'), h('main', { 'class': 'waitv' }, h('h1', {}, p.on && p.qr ? 'スマホのカメラで読み取る' : 'スマホからも開けます'),
        p.error && h('div', { 'class': 'fail', role: 'alert' }, h('b', {}, p.error)),
        p.on && p.qr ? [h('div', { 'class': 'qr' }, h('svg', { viewBox: '0 0 ' + p.qr.size + ' ' + p.qr.size, role: 'img', 'aria-label': 'スマホで開くためのQRコード' }, h('path', { d: p.qr.d }))),
          h('ul', { 'class': 'note' }, h('li', {}, 'スマホを、このPCと同じWi-Fiにつないでください。'), h('li', {}, '開いたら「ホーム画面に追加」しておくと、次からすぐ使えます。'), h('li', {}, 'Androidのアプリを入れてあるなら、開いた画面のメニューの「スマホのアプリとつなぐ」で、アプリとも同期できます。'), h('li', {}, 'PCでこのアプリが動いている間だけ使えます。'), h('li', {}, 'このQRコードを読み取った人は、抱負と記録を見たり書きかえたりできます。家族以外には見せないでください。'), h('li', {}, '開けない時は、Windowsのファイアウォールで Node.js を許可してください。Wi-Fiが「パブリック」になっているPCでは、「パブリック」の方にも許可が要ります。')),
          h('div', { 'class': 'links' }, btn('QRコードを作り直す', function () { ask('QRコードを作り直しますか？', 'これまでに読み取ったスマホは使えなくなります。もう一度読み取ってください。', '作り直す', function () { set({ renew: true }, '作り直しました'); }); }, 'link'), btn('スマホから使うのをやめる', function () { set({ on: false }, 'スマホからは開けなくなりました'); }, 'link warn'))]
          : [h('p', { 'class': 'lead' }, '同じWi-Fiにいる間、スマホやタブレットでも同じ画面と記録を使えます。今はこのPCからしか開けません。'), btn(p.on ? 'もう一度ためす' : 'スマホから使えるようにする', function () { set({ on: true }); }, 'main wide tall')])];
    },
    door: function () { return h('main', { 'class': 'welcome' }, h('div', { 'class': 'sun', 'aria-hidden': 'true' }), h('h1', {}, view.title), h('p', {}, view.text), btn('もう一度開く', function () { location.reload(); }, 'main wide tall')); },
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
        btn('Claudeに頼む', function () { var s = Core.str(f.value, 300); if (!s) return toast('直したいことを書いてください'); clear('fix' + it.id); start({ kind: 'fix', item: it.id, ask: s }); }, 'main wide tall'), claudeLine()));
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

  // ───────── Claudeに頼む ─────────
  function busy() { return !!job && job.step !== 'done' && job.step !== 'failed'; }
  function checkClaude(now) {
    return Link.call('GET', 'claude' + (now ? '?fresh=1' : '')).then(function (c) {
      var ready = claude && !claude.loggedIn && c.loggedIn, same = JSON.stringify(c) === JSON.stringify(claude);
      claude = c;
      if (ready && view.name === 'connect') { toast('Claudeとつながりました'); if (view.then) return start(view.then, true); view.note = ''; }
      if (!same) redraw();
    }, function () { /* つながらない時の知らせは sync が出す */ });
  }
  /** つなぎの画面を開いている間は、ログインが済むのを待つ */
  function watchClaude() { if (view.name === 'connect' && !document.hidden && !(claude && claude.loggedIn)) checkClaude(true); }
  function login() {
    Link.call('POST', 'claude/login', {}).then(function (r) {
      view.opened = true;
      view.note = r.opened ? '窓を開きました。ブラウザの画面で許可してください。終わるまで、ここで待っています。' : 'このPCでは窓を開けませんでした。ターミナルで「claude auth login」を実行してください。';
      if (claude && claude.loggedIn) claude = null;
      draw(); checkClaude(true);
    }, function (e) { toast(e.message); });
  }
  function claudeLine() {
    var c = claude, ok = c && c.loggedIn;
    return h('p', { 'class': 'cline' + (ok ? ' ok' : '') }, h('i', { 'aria-hidden': 'true' }), h('span', {}, !c ? 'Claudeを確かめています' : !c.found ? 'Claude Codeが見つかりません' : !ok ? 'Claudeにログインしていません' : c.billed ? 'APIの料金がかかるClaudeで作ります' : 'PCのClaude' + (c.plan ? '（' + c.plan + '）' : '') + 'で作ります'),
      c && (!ok || c.billed) && btn('つなぐ', function () { go({ name: 'connect' }); }, 'link'));
  }
  /** o: { kind, item, wish, answers, ask, base } */
  function start(o, sw) {
    if (starting) return;
    starting = true; quit = false; jobNo++;
    job = { id: '', step: 'think', order: { kind: o.kind, item: o.item || '', wish: o.wish || '', answers: o.answers || [], ask: o.ask || '', base: o.base || null }, seconds: 0 };
    (sw ? swap : go)({ name: 'wait' });
    whenSaved(function () {
      Link.call('POST', 'job', o).then(function (r) { starting = false; jobNo++; job = r.job; if (quit) leave(); else sync(); }, function (e) {
        starting = false; jobNo++; job = null;
        if (quit) return;
        if (e.code === 'login' || e.code === 'missing') { claude = { found: e.code === 'login', loggedIn: false }; swap({ name: 'connect', then: o }); checkClaude(true); return; }
        if (e.code === 'running') { toast('いま別の画面を作っています。終わってから頼んでください'); sync(); return; }
        job = { id: '', step: 'failed', order: o, error: { code: e.code, message: e.message } }; job.order.answers = o.answers || []; draw();
      });
    });
  }
  function setJob(j) {
    if (starting || (job && !job.id)) return;                       // 頼みが届く前の画面は、そのまま見せておく
    var was = job, mark = function (x) { return x ? JSON.stringify([x.id, x.step, x.seen, x.error]) : ''; }, shown = was && was.seen ? was.seen.parts.length : 0, e;
    job = j;
    if (!j && was && view.name === 'wait') return home();
    if (j && j.step === 'done' && view.name === 'wait') return showJob();
    if (j && j.step === 'done' && was && was.step !== 'done') toast('画面ができました');
    if (mark(was) !== mark(j)) { if (view.name === 'wait') { view.shown = shown; draw(); } else if (view.name === 'home') redraw(); }
    else if (j && (e = document.querySelector('[data-seconds]'))) e.textContent = String(j.seconds);
  }
  function showJob() {
    var o = job.order;
    stack = [{ v: { name: 'home' }, y: 0 }];
    swap({ name: 'preview', spec: job.spec, dropped: job.dropped, fix: o.kind === 'fix' && item(o.item) ? o.item : '', wish: o.wish || job.spec.title, answers: o.answers });
  }
  /** できあがりを受け取った、またはやめた */
  function leave() {
    if (!job) return;
    var id = job.id;
    job = null; jobNo++; quit = starting;
    if (id) whenSaved(function () { Link.call('DELETE', 'job?id=' + id).then(function () { jobNo++; }, function () { /* 残っていても、一覧からやめられる */ }); });
  }
  function quitJob() {
    var o = job.order;
    leave();
    if (o.base) { stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'preview', spec: o.base, fix: o.item || '', wish: o.wish, answers: o.answers }); }
    else if (o.kind === 'fix' && item(o.item)) { stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: o.item }); }
    else goBack();
  }
  function accept() {
    var it, t = today();
    if (view.fix && item(view.fix)) { it = item(view.fix); Core.applySpec(it, view.spec, t); it.snooze = Core.addDays(t, 4); }
    else { var id = 'i' + Date.now().toString(36); while (item(id)) id += 'x'; it = Core.newItem(view.spec, view.wish, view.answers, t, id); S.items.unshift(it); }
    clear('refine'); save(); leave(); stack = [{ v: { name: 'home' }, y: 0 }]; swap({ name: 'item', id: it.id });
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
      ['この抱負を消す', function () { ask('「' + it.spec.title + '」を消しますか？', 'これまでの記録も全部消えます。元に戻せません。', '消す', function () { S.items.splice(S.items.indexOf(it), 1); if (job && job.order.item === it.id) leave(); save(); home(); }); }, true]]);
  }
  function rename(it) {
    var a = h('input', { type: 'text', value: it.spec.title, maxlength: 24 }), b = h('input', { type: 'date', value: it.spec.deadline }), col = it.spec.color, box = h('div', { 'class': 'chips' });
    function paint() { box.textContent = ''; Object.keys(Core.COLORS).forEach(function (c) { box.appendChild(btn(Core.COLORS[c], function () { col = c; paint(); }, 'chip c-' + c + (c === col ? ' sel' : ''), { 'aria-pressed': c === col ? 'true' : 'false' })); }); }
    paint();
    openSheet([h('div', { 'class': 'form' }, h('label', {}, h('span', {}, '名前'), a), h('label', {}, h('span', {}, '期限（なくてもよい）'), b), h('div', { 'class': 'lab' }, h('span', {}, '色'), box)), h('div', { 'class': 'row' }, btn('閉じる', closeSheet, 'soft'), btn('保存する', function () { var s = Core.str(a.value, 24); if (!s) return toast('名前を書いてください'); it.spec.title = s; it.spec.deadline = Core.isYmd(b.value) ? b.value : ''; it.spec.color = col; closeSheet(); save(); draw(); }, 'main grow'))]);
  }
  function homeMenu() {
    menu([/Android/.test(navigator.userAgent) && ['スマホのアプリとつなぐ', function () { go({ name: 'pair' }); }], local && ['スマホで使う', function () { go({ name: 'phone' }); }], ['Claudeとのつなぎ', function () { go({ name: 'connect' }); checkClaude(true); }],
      ['バックアップを書き出す', function () { Link.saveFile('抱負バックアップ-' + today() + '.json', JSON.stringify(S)); }], ['バックアップから戻す', pickBackup], ['このアプリについて', function () {
        openSheet([h('h2', {}, '抱負 ' + version), h('ul', { 'class': 'note' }, h('li', {}, '記録は、PCのこのアプリの data フォルダーに保存します。日ごとの控えも14日分残します。つないだスマホのアプリにも、同じ記録が入ります。'), h('li', {}, 'Claudeに頼む時は、抱負と質問の答え、今の画面、進みぐあい（数と日数）を送ります。日記や感想の文は送りません。'), h('li', {}, '画面づくりには、PCのClaude Codeのログインを使います。このアプリは、パスワードやメールアドレスを読みません。'), h('li', {}, '体やお金の大事な判断は、専門の人に確かめてください。')), btn('閉じる', closeSheet, 'soft wide')]);
      }]]);
  }
  function pickBackup() { Link.openFile(restore, function () { toast('このファイルは読めませんでした'); }); }
  function restore(text) {
    var s;
    try { s = Core.cleanState(JSON.parse(text), today()); } catch (e) { return toast('このファイルは抱負のバックアップではないようです'); }
    if (!s.items.length) return toast('バックアップに抱負が入っていませんでした');
    function put() { S = s; awake(); save(); home(); toast(s.items.length + '件の抱負を戻しました'); }
    if (S.items.length) ask('バックアップに入れ替えますか？', '今ある' + S.items.length + '件は消えて、バックアップの' + s.items.length + '件になります。', '入れ替える', put); else put();
  }

  // ───────── タイマー ─────────
  function timers(fn) { S.items.forEach(function (it) { it.spec.parts.forEach(function (p) { if (p.type === 'timer' && it.data[p.id].end > 0) fn(it, p, it.data[p.id]); }); }); }
  function awake() { var on = false; timers(function () { on = true; }); Link.keepOn(on); }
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
    if (stale && !typing()) { stale = false; draw(); }
  }

  // ───────── 描く ─────────
  function draw() {
    var y = window.scrollY || 0, v = V[view.name]();
    root.textContent = ''; add(root, v); root.className = 'v-' + view.name + (fresh ? ' fresh' : '');
    if (!fresh) window.scrollTo(0, y);
    fresh = false;
  }
  // ブラウザの「戻る」でも、アプリの中で1つ前へ戻る
  function goBack() { if (!back()) home(); }
  function guardBack() {
    history.pushState({ houfu: 1 }, '');
    window.addEventListener('popstate', function () { if (back()) history.pushState({ houfu: 1 }, ''); else history.back(); });
  }
  function init() {
    root = document.getElementById('app'); last = today();
    // 新しい版に入れ替えたあと、前の版のサーバーがまだ動いている（merge.js を知らない）
    if (typeof Merge === 'undefined') { view = { name: 'door', title: '新しい版になりました', text: 'PCの「抱負」を一度終わらせて、開き直してください。記録はそのまま残ります。' }; draw(); return; }
    Link.enter().then(function () { return Link.call('GET', 'start'); }).then(function (r) {
      S = Core.cleanState(r.state, last); base = Merge.copy(S); rev = r.rev; job = r.job; local = r.local; version = r.version;
      view = { name: 'home' }; fresh = true; draw(); awake(); guardBack();
      if (r.notice) toast(r.notice);
      checkClaude();
      setInterval(tick, 500); setInterval(watchClaude, 4000); syncT = setTimeout(sync, busy() ? 700 : 5000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) { tick(); sync(); watchClaude(); awake(); } });
    }).catch(function (e) {
      view = e.code === 'key' ? { name: 'door', title: 'QRコードを読み取ってください', text: 'PCの「抱負」で、メニューの「スマホで使う」を開くとQRコードが出ます。' } : { name: 'door', title: 'PCにつながりません', text: 'PCで「抱負」が動いているか、同じWi-Fiにいるかを確かめてください。' };
      draw();
    });
  }
  return { init: init, back: back };
})();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', App.init); else App.init();
