/* 部品の見た目と操作。文字はすべて textContent で入れる（Claude の答えを HTML として扱わない） */
function h(tag, at) {
  var svg = /^(svg|path|circle|line|polyline|g|rect|stext)$/.test(tag), e, k, i;
  e = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag === 'stext' ? 'text' : tag) : document.createElement(tag);
  for (k in at || {}) {
    if (at[k] === null || at[k] === undefined || at[k] === false) continue;
    if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), at[k]);
    else if (k === 'value') e.value = at[k];
    else e.setAttribute(k, at[k] === true ? '' : at[k]);
  }
  for (i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function add(e, c) {
  if (c === null || c === undefined || c === false) return;
  if (Array.isArray(c)) c.forEach(function (x) { add(e, x); });
  else e.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
}
function ring(done, total, size, label) {
  var r = 42, c = 2 * Math.PI * r, f = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return h('div', { 'class': 'ring', style: 'width:' + size + 'px;height:' + size + 'px' },
    h('svg', { viewBox: '0 0 100 100', width: size, height: size, 'aria-hidden': 'true' },
      h('circle', { cx: 50, cy: 50, r: r, fill: 'none', 'class': 'ring-bg' }),
      f > 0 && h('circle', { cx: 50, cy: 50, r: r, fill: 'none', 'class': 'ring-fg', 'stroke-dasharray': (c * f).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 50 50)' })),
    h('div', { 'class': 'ring-in' }, label));
}
function bar(f) { return h('div', { 'class': 'bar' }, h('i', { style: 'width:' + (Math.min(1, Math.max(0, f)) * 100).toFixed(1) + '%' })); }
function btn(text, fn, cls, at) { at = at || {}; at['class'] = 'btn ' + (cls || ''); at.type = 'button'; at.onclick = fn; return h('button', at, text); }
function md(s) { var p = s.split('-'); return Number(p[1]) + '/' + Number(p[2]); }
function seedPick(list, not) {
  if (list.length < 2) return list[0];
  var x; do { x = list[Math.floor(Math.random() * list.length)]; } while (x === not);
  return x;
}

/* x: { item, today, act(fn, 知らせる言葉), save(), draw(), ui: 部品ごとの一時状態, field(名前, 属性) } */
var Parts = {
  counter: function (p, d, x) {
    var v = Core.value(p, d, x.today), c = p.cfg, per = { day: '今日', week: '今週', month: '今月', all: 'これまで' }[c.per];
    function go(n) { return function () { x.act(function () { var t = Core.tidy((d.log[x.today] || 0) + n); if (t > 0) d.log[x.today] = t; else delete d.log[x.today]; }, n > 0 && v < c.goal && v + n >= c.goal ? '目標に届きました' : '', n < 0); }; }
    return [h('div', { 'class': 'mid' }, ring(v, c.goal, 116, [h('b', {}, Core.fmt(v)), h('small', {}, '/' + Core.fmt(c.goal) + c.unit)])),
      h('p', { 'class': 'cap mid' }, v >= c.goal ? per + 'の目標に届きました' : per + 'あと' + Core.fmt(c.goal - v) + c.unit),
      h('div', { 'class': 'row' }, btn('−', go(-c.step), 'soft sq', { 'aria-label': '減らす', disabled: !(d.log[x.today] > 0) }), btn('＋' + Core.fmt(c.step), go(c.step), 'main grow'))];
  },
  meter: function (p, d, x) {
    var v = Core.value(p, d, x.today), c = p.cfg, pc = Core.pace(p, d, x.item, x.today), last = d.adds[d.adds.length - 1], inp;
    function put(n) { if (n) x.act(function () { d.adds.push({ t: x.today, n: n }); x.clear(p.id + ':n'); }, v < c.goal && v + n >= c.goal ? '目標達成です' : '＋' + Core.fmtU(n, c.unit)); }
    inp = x.field(p.id + ':n', { inputmode: 'decimal', placeholder: '数を入れる', 'aria-label': '足す数' });
    return [h('p', { 'class': 'big' }, Core.fmt(v), h('small', {}, c.unit)), bar(v / c.goal),
      h('p', { 'class': 'cap split' }, h('span', {}, '目標 ' + Core.fmtU(c.goal, c.unit)), h('span', {}, Core.fmt(Math.min(100, Math.max(0, v / c.goal * 100)), 0) + '%')),
      pc && h('p', { 'class': 'say' }, '期限まで、1' + (pc.per === '月' ? 'か月' : pc.per === '週' ? '週間' : '日') + 'あたり' + Core.fmtU(Math.ceil(pc.n), c.unit) + 'で届きます'),
      c.quick.length > 0 && h('div', { 'class': 'chips' }, c.quick.map(function (n) { return btn('＋' + Core.fmt(n), function () { put(n); }, 'chip'); })),
      h('div', { 'class': 'row' }, inp, btn('足す', function () { var n = Core.num(inp.value); if (n === null) x.toast('数を入れてください'); else put(n); }, 'main')),
      last && h('p', { 'class': 'cap split' }, h('span', {}, '前回 ' + md(last.t) + '　' + (last.n > 0 ? '＋' : '') + Core.fmtU(last.n, c.unit)), btn('取り消す', function () { x.act(function () { d.adds.pop(); }, '取り消しました', true); }, 'link'))];
  },
  cards: function (p, d, x) {
    var u = x.ui, c = p.cfg, due = Core.dueCards(p, d, x.today), n = d.log[x.today] || 0, known = Core.value(p, d, x.today), card, out;
    if (u.day !== x.today) { u.day = x.today; u.q = null; u.more = false; }
    var names = due.map(function (q) { return q.f; });
    u.q = (u.q || []).filter(function (f) { return names.indexOf(f) >= 0; });
    names.forEach(function (f) { if (u.q.indexOf(f) < 0) u.q.push(f); });
    card = due.filter(function (q) { return q.f === u.q[0]; })[0];
    function rate(ok) {
      return function () {
        x.act(function () {
          var b = d.box['k:' + card.f] || { lv: 0, due: '' };
          b.lv = ok ? Math.min(6, b.lv + 1) : 0; b.due = ok ? Core.addDays(x.today, [0, 1, 2, 4, 8, 16, 32][b.lv]) : x.today;
          d.box['k:' + card.f] = b; d.log[x.today] = n + 1; u.open = false; u.q.shift(); if (!ok) u.q.push(card.f);
          if (n + 1 === c.daily || (n + 1 < c.daily && ok && due.length === 1)) { x.feed(p); x.toast('今日のカードはここまでで十分です'); }
        });
      };
    }
    out = [h('p', { 'class': 'cap split' }, h('span', {}, '今日 ' + n + '枚　あと ' + Math.min(due.length, Math.max(0, c.daily - n)) + '枚'), h('span', {}, '覚えた ' + known + '/' + c.cards.length + '枚'))];
    if (card && (n < c.daily || u.more)) {
      out.push(h('button', { type: 'button', 'class': 'flip' + (u.open ? ' open' : ''), onclick: function () { u.open = !u.open; x.draw(); } },
        h('b', {}, card.f), u.open ? [h('span', { 'class': 'back' }, card.b), card.ex && h('small', {}, card.ex)] : h('small', {}, '押すと答えが出ます')));
      if (u.open) out.push(h('div', { 'class': 'row' }, btn('まだ', rate(false), 'soft grow'), btn('覚えた', rate(true), 'main grow')));
    } else {
      out.push(h('p', { 'class': 'done' }, card ? '今日の分は終わりです' : '今日めくるカードはありません'));
      if (card) out.push(btn('もう少しめくる', function () { u.more = true; x.draw(); }, 'soft wide'));
    }
    if (u.add) {
      var f = x.field(p.id + ':f', { placeholder: '表（覚えたい言葉）', maxlength: 60 }), b = x.field(p.id + ':b', { placeholder: '裏（意味）', maxlength: 80 });
      out.push(h('div', { 'class': 'form' }, f, b, h('div', { 'class': 'row' }, btn('閉じる', function () { u.add = false; x.draw(); }, 'soft'), btn('足す', function () {
        var a = Core.str(f.value, 60), z = Core.str(b.value, 80);
        if (!a || !z) return x.toast('表と裏の両方を書いてください');
        if (c.cards.length >= 60) return x.toast('カードは60枚までです');
        if (c.cards.some(function (q) { return q.f === a; })) return x.toast('同じ表のカードがあります');
        c.cards.push({ f: a, b: z, ex: '' }); x.clear(p.id + ':f'); x.clear(p.id + ':b'); x.save(); x.draw(); x.toast('足しました');
      }, 'main grow'))));
    } else out.push(btn('カードを足す', function () { u.add = true; x.draw(); }, 'link'));
    return out;
  },
  timer: function (p, d, x) {
    var c = p.cfg, today = d.log[x.today] || 0, total = Core.value(p, d, x.today), run = d.end > 0, paused = !run && d.left > 0;
    var ms = run ? Math.max(0, d.end - Date.now()) : paused ? d.left : c.minutes * 6e4;
    function stop() {
      var left = run ? Math.max(0, d.end - Date.now()) : d.left, m = Math.floor((d.len * 6e4 - left) / 6e4);
      x.act(function () { d.end = 0; d.left = 0; if (m > 0) { d.log[x.today] = Core.tidy(today + m); x.feed(p, m); } }, m > 0 ? m + '分を記録しました' : '1分に届かなかったので記録していません', m < 1);
      x.awake();
    }
    return [h('p', { 'class': 'clock', 'data-timer': p.id }, clock(ms)),
      h('p', { 'class': 'cap mid' }, c.what ? c.what : '1回' + c.minutes + '分'),
      run || paused
        ? h('div', { 'class': 'row' }, btn(run ? '一時停止' : '続ける', function () {
          if (run) { d.left = Math.max(1, d.end - Date.now()); d.end = 0; } else { d.end = Date.now() + d.left; d.left = 0; }
          x.save(); x.draw(); x.awake();
        }, 'soft grow'), btn('ここまで', stop, 'main grow'))
        : btn('始める', function () { x.sound(); d.len = c.minutes; d.end = Date.now() + c.minutes * 6e4; d.left = 0; x.save(); x.draw(); x.awake(); }, 'main wide'),
      h('p', { 'class': 'cap mid' }, h('span', { 'class': 'nb' }, '今日 ' + Core.fmt(today) + '分'), '　', h('span', { 'class': 'nb' }, '合計 ' + (total >= 120 ? Core.fmt(total / 60) + '時間' : Core.fmt(total) + '分')))];
  },
  calendar: function (p, d, x) {
    var u = x.ui, first = (u.m || x.today.slice(0, 7)) + '-01', c = p.cfg, cells = [], i, s, n = 0, st = Core.streak(d.days, x.today), on = Core.has(d.days, x.today), wk = 0;
    for (i = 0; i < 7; i++) if (Core.has(d.days, Core.addDays(Core.weekStart(x.today), i))) wk++;
    function flip(day) { x.act(function () { if (Core.has(d.days, day)) delete d.days[day]; else d.days[day] = 1; }, '', Core.has(d.days, day), day); }
    for (i = 0; i < 7; i++) cells.push(h('span', { 'class': 'wd' }, Core.DOWJ[i]));
    for (i = 0; i < Core.dow(first); i++) cells.push(h('span', {}));
    for (s = first; s.slice(0, 7) === first.slice(0, 7); s = Core.addDays(s, 1)) (function (s) {
      var yes = Core.has(d.days, s); if (yes) n++;
      cells.push(h('button', { type: 'button', 'class': 'day' + (yes ? ' on' : '') + (s === x.today ? ' now' : ''), disabled: s > x.today, 'aria-label': md(s) + (yes ? ' できた日' : ''), onclick: function () { flip(s); } }, Number(s.slice(8))));
    })(s);
    function move(k) { return function () { var y = Number(first.slice(0, 4)), m = Number(first.slice(5, 7)) - 1 + k; u.m = Core.ymd(new Date(y, m, 1)).slice(0, 7); x.draw(); }; }
    return [h('p', { 'class': 'cap split' }, h('span', {}, st > 1 ? st + '日続いています' : '今月 ' + n + '日'), h('span', {}, '今週 ' + wk + '/' + c.week + '日')),
      btn(on ? '今日は印をつけました' : '今日、' + c.label, function () { flip(x.today); }, on ? 'soft wide' : 'main wide'),
      h('div', { 'class': 'split nav' }, btn('‹', move(-1), 'link', { 'aria-label': '前の月' }), h('b', {}, Number(first.slice(0, 4)) + '年' + Number(first.slice(5, 7)) + '月'), btn('›', move(1), 'link', { 'aria-label': '次の月', disabled: first.slice(0, 7) >= x.today.slice(0, 7) })),
      h('div', { 'class': 'cal' }, cells)];
  },
  quit: function (p, d, x) {
    var c = p.cfg, since = Core.quitSince(p, d), n = Core.value(p, d, x.today), best = Math.max(d.best, n);
    return [h('p', { 'class': 'big mid' }, n, h('small', {}, '日')), h('p', { 'class': 'cap mid' }, (c.thing ? c.thing + 'をやめて　' : '') + md(since) + 'から'),
      h('div', { 'class': 'pair' }, h('div', {}, h('b', {}, best + '日'), h('small', {}, '最長')), c.save > 0 && h('div', {}, h('b', {}, Core.fmt(n * c.save, 0) + '円'), h('small', {}, '浮いたお金'))),
      btn('またやってしまった', function () {
        x.ask('今日から数え直しますか？', '最長記録の' + best + '日はそのまま残ります。やり直した回数だけ、自分のことがわかってきます。', '数え直す', function () {
          x.act(function () { d.best = best; d.since = x.today; if (d.resets.indexOf(x.today) < 0) d.resets.push(x.today); }, 'また今日から始めましょう');
        });
      }, 'link')];
  },
  rescue: function (p, d, x) {
    var n = Core.value(p, d, x.today);
    return [c1(p.cfg.reason) && h('p', { 'class': 'say' }, p.cfg.reason), btn('今、したくなっている', function () { x.rescue(p, d); }, 'main wide tall'),
      n > 0 && h('p', { 'class': 'cap mid' }, 'これまで' + n + '回乗りこえました')];
    function c1(s) { return !!s; }
  },
  checklist: function (p, d, x) {
    var c = p.cfg, inp, u = x.ui, n = Core.value(p, d, x.today);
    return [h('p', { 'class': 'cap split' }, h('span', {}, { none: 'ぜんぶで', day: '今日', week: '今週' }[c.repeat]), h('span', {}, n + '/' + c.items.length)), bar(n / c.items.length),
      c.items.map(function (s) {
        var on = Core.checked(p, d, s, x.today);
        return h('button', { type: 'button', 'class': 'tick' + (on ? ' on' : ''), role: 'checkbox', 'aria-checked': on ? 'true' : 'false', onclick: function () { x.act(function () { if (on) delete d.done['k:' + s]; else d.done['k:' + s] = x.today; }, !on && n + 1 === c.items.length ? '全部できました' : '', on); } }, h('i', {}, on ? '✓' : ''), h('span', {}, s));
      }),
      u.add ? h('div', { 'class': 'row' }, inp = x.field(p.id + ':add', { placeholder: '足す項目', maxlength: 60 }), btn('足す', function () {
        var s = Core.str(inp.value, 60); if (!s) return x.toast('項目を書いてください');
        if (c.items.length >= 30) return x.toast('項目は30個までです');
        if (c.items.indexOf(s) >= 0) return x.toast('同じ項目があります');
        c.items.push(s); x.clear(p.id + ':add'); x.save(); x.draw();
      }, 'main')) : btn('項目を足す', function () { u.add = true; x.draw(); }, 'link')];
  },
  roadmap: function (p, d, x) {
    var next = p.cfg.steps.filter(function (s) { return !d.done['k:' + s.name]; })[0];
    return h('div', { 'class': 'road' }, p.cfg.steps.map(function (s) {
      var on = !!d.done['k:' + s.name], left = s.due ? Core.diff(x.today, s.due) : null;
      return h('button', { type: 'button', 'class': 'stop' + (on ? ' on' : '') + (s === next ? ' next' : ''), role: 'checkbox', 'aria-checked': on ? 'true' : 'false', onclick: function () { x.act(function () { if (on) delete d.done['k:' + s.name]; else d.done['k:' + s.name] = x.today; }, on ? '' : '1つ進みました', on); } },
        h('i', {}, on ? '✓' : ''), h('span', {}, h('b', {}, s.name), h('small', {}, on ? md(d.done['k:' + s.name]) + ' 完了' : s.due ? md(s.due) + (left > 0 ? 'まで　あと' + left + '日' : left === 0 ? '　今日が目安' : 'が目安でした') : '')));
    }));
  },
  schedule: function (p, d, x) {
    var k = Core.dow(x.today), by = {}, on = Core.has(d.done, x.today), wk = Core.weekStart(x.today), t;
    p.cfg.days.forEach(function (y) { by[y.day] = y.todo; }); t = by[Core.DOW[k]];
    return [h('p', { 'class': 'today' }, h('small', {}, '今日（' + Core.DOWJ[k] + '）'), h('b', {}, t || 'お休み')),
      t && btn(on ? '今日の分は終わりました' : 'やった', function () { x.act(function () { if (on) delete d.done[x.today]; else { d.done[x.today] = 1; x.feed(p); } }, on ? '' : 'おつかれさまです', on); }, on ? 'soft wide' : 'main wide'),
      h('ul', { 'class': 'week' }, Core.DOW.map(function (w, i) { return h('li', { 'class': i === k ? 'now' : '' }, h('b', {}, Core.DOWJ[i]), h('span', { 'class': by[w] ? '' : 'rest' }, by[w] || 'お休み'), Core.has(d.done, Core.addDays(wk, i)) && h('i', {}, '✓')); }))];
  },
  rotation: function (p, d, x) {
    return Core.rotationRows(p, d, x.today).map(function (r) {
      var due = r.left <= 0;
      return h('div', { 'class': 'line' + (due ? ' due' : '') }, h('span', { 'class': 'grow' }, h('b', {}, r.name), h('small', {}, r.ago === null ? r.every + '日ごと　まだ記録なし' : (r.ago === 0 ? '今日' : r.ago + '日前') + '　' + (r.left > 0 ? '次は' + r.left + '日後' : 'そろそろです'))),
        btn(r.ago === 0 ? '✓' : 'やった', function () { x.act(function () { if (r.ago === 0) delete d.last['k:' + r.name]; else d.last['k:' + r.name] = x.today; }, r.ago === 0 ? '取り消しました' : '記録しました', r.ago === 0); }, due ? 'main' : 'soft', r.ago === 0 ? { 'aria-label': r.name + 'の今日の記録を取り消す' } : null));
    });
  },
  log: function (p, d, x) {
    var c = p.cfg, time = c.unit === '時:分', last = d.pts[d.pts.length - 1], first = d.pts[0], inp, dif;
    inp = x.field(p.id + ':v', time ? { type: 'time', 'aria-label': '時刻' } : { inputmode: 'decimal', placeholder: '今日の数字', 'aria-label': '今日の数字' });
    dif = last && d.pts.length > 1 ? Core.tidy(last.v - first.v) : 0;
    return [last && h('p', { 'class': 'big' }, time ? Core.fmtU(last.v, c.unit) : [Core.fmt(last.v, 2), h('small', {}, c.unit)], c.target !== null && h('small', { 'class': 'side' }, '目標 ' + Core.fmtU(c.target, c.unit, 2))),
      dif !== 0 && !time && h('p', { 'class': 'cap' }, '始めてから ' + (dif > 0 ? '＋' : '') + Core.fmtU(dif, c.unit, 2)),
      d.pts.length > 1 && chart(d.pts.slice(-60), c),
      !last && h('p', { 'class': 'cap' }, '記録を2回入れると、線グラフになります'),
      h('div', { 'class': 'row' }, inp, btn('記録', function () {
        var m, v = time ? ((m = /^(\d{1,2}):(\d{2})/.exec(inp.value)) ? Number(m[1]) + Number(m[2]) / 60 : null) : Core.num(inp.value);
        if (v === null) return x.toast(time ? '時刻を選んでください' : '数を入れてください');
        x.act(function () { if (last && last.t === x.today) last.v = Core.tidy(v); else d.pts.push({ t: x.today, v: Core.tidy(v) }); x.clear(p.id + ':v'); }, last && last.t === x.today ? '今日の記録を直しました' : '記録しました');
      }, 'main')),
      last && h('p', { 'class': 'cap split' }, h('span', {}, '前回 ' + md(last.t)), btn('前回を消す', function () { x.act(function () { d.pts.pop(); }, '消しました', true); }, 'link'))];
  },
  journal: function (p, d, x) {
    var q = p.cfg.prompts.length ? p.cfg.prompts[Core.dayNo(x.today) % p.cfg.prompts.length] : '今日のひとこと', u = x.ui, list = d.entries.slice().reverse(), t;
    t = x.field(p.id + ':t', { rows: 3, placeholder: 'ひとことで大丈夫です', maxlength: 1000, 'aria-label': q }, 'textarea');
    return [h('p', { 'class': 'ask' }, q), t, btn('残す', function () {
      var a = Core.str(t.value, 1000); if (!a) return x.toast('ひとこと書いてください');
      x.act(function () { d.entries.push({ t: x.today, q: Core.str(q, 60), a: a }); x.clear(p.id + ':t'); }, '残しました');
    }, 'main wide'),
    (u.all ? list : list.slice(0, 2)).map(function (e) {
      return h('div', { 'class': 'entry' }, h('small', {}, md(e.t) + '　' + e.q), h('p', {}, e.a), u.all && btn('消す', function () { x.ask('この記録を消しますか？', '消すと元に戻せません。', '消す', function () { x.act(function () { d.entries = d.entries.filter(function (y) { return y !== e; }); }, '消しました', true); }); }, 'link'));
    }),
    list.length > 0 && btn(u.all ? '閉じる' : 'これまでの' + list.length + '件を見る', function () { u.all = !u.all; x.draw(); }, 'link')];
  },
  picker: function (p, d, x) {
    var c = p.cfg, hit = d.t === x.today && d.item, on = Core.has(d.done, x.today);
    return [h('div', { 'class': 'lot' + (hit ? ' hit' : '') }, hit ? h('b', {}, d.item) : h('small', {}, c.items.length + '個の中から1つ選びます')),
      h('div', { 'class': 'row' }, btn(hit ? '引き直す' : c.button, function () { d.item = seedPick(c.items, d.item); d.t = x.today; x.save(); x.draw(); }, hit ? 'soft grow' : 'main grow'),
        hit && btn(on ? '✓ やった' : 'これをやった', function () { x.act(function () { if (on) delete d.done[x.today]; else { d.done[x.today] = 1; x.feed(p); } }, on ? '' : 'おつかれさまです', on); }, on ? 'soft grow' : 'main grow'))];
  },
  collection: function (p, d, x) {
    var c = p.cfg, u = x.ui, n = d.items.length, list = d.items.slice().reverse(), name, note, i, stars = [];
    if (u.add) {
      name = x.field(p.id + ':name', { placeholder: c.what, maxlength: 60 }); note = x.field(p.id + ':note', { placeholder: '感想（なくてもよい）', maxlength: 200 });
      for (i = 1; i <= 5; i++) (function (i) { stars.push(btn(i <= (u.s || 0) ? '★' : '☆', function () { u.s = u.s === i ? 0 : i; x.draw(); }, 'star', { 'aria-label': '星' + i })); })(i);
    }
    return [h('p', { 'class': 'big' }, n, h('small', {}, '/' + c.goal + c.unit)), bar(n / c.goal),
      u.add ? h('div', { 'class': 'form' }, name, h('div', { 'class': 'stars' }, stars), note, h('div', { 'class': 'row' }, btn('閉じる', function () { u.add = false; x.draw(); }, 'soft'), btn('足す', function () {
        var s = Core.str(name.value, 60); if (!s) return x.toast(c.what + 'を書いてください');
        x.act(function () { d.items.push({ t: x.today, name: s, stars: u.s || 0, note: Core.str(note.value, 200) }); u.add = false; u.s = 0; x.clear(p.id + ':name'); x.clear(p.id + ':note'); }, n + 1 === c.goal ? '目標の数に届きました' : (n + 1) + c.unit + 'になりました');
      }, 'main grow'))) : btn('1つ足す', function () { u.add = true; x.draw(); }, 'main wide'),
      (u.all ? list : list.slice(0, 3)).map(function (e) {
        return h('div', { 'class': 'entry' }, h('small', {}, md(e.t) + (e.stars ? '　' + '★★★★★'.slice(0, e.stars) : '')), h('p', {}, e.name), e.note && h('small', {}, e.note),
          u.all && btn('消す', function () { x.ask('「' + e.name + '」を消しますか？', '消すと元に戻せません。', '消す', function () { x.act(function () { d.items = d.items.filter(function (y) { return y !== e; }); }, '消しました', true); }); }, 'link'));
      }), n > 0 && btn(u.all ? '閉じる' : '全部見る', function () { u.all = !u.all; x.draw(); }, 'link')];
  },
  budget: function (p, d, x) {
    var c = p.cfg, left = Core.value(p, d, x.today), y = Number(x.today.slice(0, 4)), m = Number(x.today.slice(5, 7)), days = new Date(y, m, 0).getDate() - Number(x.today.slice(8)) + 1, u = x.ui, inp, last = d.spend[d.spend.length - 1];
    inp = x.field(p.id + ':n', { inputmode: 'decimal', placeholder: '使った金額', 'aria-label': '使った金額' });
    if (c.cats.length && c.cats.indexOf(u.c) < 0) u.c = c.cats[0];
    return [h('p', { 'class': 'cap' }, '今月あと'), h('p', { 'class': 'big' }, Core.fmt(left, 0), h('small', {}, '円')), bar(left / c.limit),
      h('p', { 'class': 'say' }, left > 0 ? '1日あたり' + Core.fmt(Math.floor(left / days), 0) + '円まで使えます（月末まで' + days + '日）' : '今月の予算を使い切りました。来月1日にまた' + Core.fmt(c.limit, 0) + '円から始まります'),
      c.cats.length > 0 && h('div', { 'class': 'chips' }, c.cats.map(function (s) { return btn(s, function () { u.c = s; x.draw(); }, 'chip' + (u.c === s ? ' sel' : ''), { 'aria-pressed': u.c === s ? 'true' : 'false' }); })),
      h('div', { 'class': 'row' }, inp, btn('引く', function () { var n = Core.num(inp.value); if (n === null || n <= 0) return x.toast('金額を入れてください'); x.act(function () { d.spend.push({ t: x.today, c: u.c || '', n: n }); x.clear(p.id + ':n'); }, Core.fmt(n, 0) + '円を引きました'); }, 'main')),
      last && h('p', { 'class': 'cap split' }, h('span', {}, '前回 ' + md(last.t) + '　' + last.c + ' ' + Core.fmt(last.n, 0) + '円'), btn('取り消す', function () { x.act(function () { d.spend.pop(); }, '取り消しました', true); }, 'link'))];
  },
  calc: function (p, d, x) {
    var c = p.cfg, outs, vals = Core.calcVars(x.item, p, x.today);
    function show() { c.outputs.forEach(function (o, i) { outs[i].textContent = Core.fmtU(Core.evalExpr(o.expr, vals), o.unit, o.digits); }); }
    outs = c.outputs.map(function () { return h('b', {}); }); show();
    return [c.inputs.map(function (f) {
      return h('label', { 'class': 'calc' }, h('span', {}, f.label), h('input', { inputmode: 'decimal', value: String(vals[f.key]), oninput: function (e) {
        var n = Core.num(e.target.value); vals[f.key] = n === null ? NaN : n; show();
        d.vals = d.vals.filter(function (v) { return v.k !== f.key; }); if (n !== null) d.vals.push({ k: f.key, v: n }); x.save(true);
      } }), h('small', {}, f.unit));
    }), h('div', { 'class': 'outs' }, c.outputs.map(function (o, i) { return h('div', {}, h('span', {}, o.label), outs[i]); }))];
  },
  note: function (p) { return h('ul', { 'class': 'note' }, p.cfg.lines.map(function (s) { return h('li', {}, s); })); }
};
function clock(ms) { var s = Math.ceil(ms / 1000), m = Math.floor(s / 60); return m + ':' + (s % 60 < 10 ? '0' : '') + s % 60; }
function chart(pts, c) {
  var W = 320, H = 132, L = 8, R = 312, T = 20, B = 108, vs = pts.map(function (q) { return q.v; }), lo, hi, t0 = Core.dayNo(pts[0].t), t1 = Core.dayNo(pts[pts.length - 1].t), best;
  if (c.target !== null) vs = vs.concat([c.target]);
  lo = Math.min.apply(null, vs); hi = Math.max.apply(null, vs); if (hi === lo) { hi += 1; lo -= 1; }
  function X(t) { return t1 === t0 ? (L + R) / 2 : L + (R - L) * (Core.dayNo(t) - t0) / (t1 - t0); }
  function Y(v) { return B - (B - T) * (v - lo) / (hi - lo); }
  best = pts[pts.length - 1];
  return h('svg', { viewBox: '0 0 ' + W + ' ' + H, 'class': 'chart', role: 'img', 'aria-label': pts.length + '回の記録のグラフ。最新は' + Core.fmtU(best.v, c.unit, 2) },
    h('line', { x1: L, x2: R, y1: B, y2: B, 'class': 'axis' }),
    c.target !== null && [h('line', { x1: L, x2: R, y1: Y(c.target), y2: Y(c.target), 'class': 'goal' }), h('stext', { x: L, y: Y(c.target) - 5, 'class': 'tx' }, '目標')],
    h('polyline', { points: pts.map(function (q) { return X(q.t).toFixed(1) + ',' + Y(q.v).toFixed(1); }).join(' '), fill: 'none', 'class': 'trend' }),
    h('circle', { cx: X(best.t), cy: Y(best.v), r: 5, 'class': 'dot' }),
    h('stext', { x: L, y: H - 6, 'class': 'tx' }, md(pts[0].t)), h('stext', { x: R, y: H - 6, 'class': 'tx', 'text-anchor': 'end' }, md(best.t)));
}
