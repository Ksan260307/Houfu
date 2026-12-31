/* 2つの場所（PC とスマホのアプリ、開いている画面どうし）で別々に進んだ抱負と記録を、1つに合わせる。
   前に同じだった時の中身（base）と比べて、それぞれが変えた分だけを取り入れる。画面にも通信にも触らない。
   - 回数や分数は、両方で増えた分を足す。積み立てや日記は、両方の分を残す
   - 同じ設定を両方で変えた時は、手元（mine）を残す
   - 片方で消したものは消す。ただし、もう片方がそのあとも使っていたら残す */
var Merge = (function () {
  'use strict';
  var C = typeof Core !== 'undefined' ? Core : require('./core.js'), has = C.has;
  var MARKS = { calendar: 1, schedule: 1, picker: 1 };                // 日付 → 数 のうち、数ではなく「できた」の印なもの
  var ONE = { timer: ['end', 'len', 'left'], picker: ['t', 'item'] };  // ばらばらに混ぜると、つじつまが合わなくなる組

  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function copy(v) { return JSON.parse(JSON.stringify(v)); }
  /** 項目の並び順によらない文字にする */
  function flat(v) {
    if (Array.isArray(v)) return '[' + v.map(flat).join() + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + flat(v[k]); }).join() + '}';
    return String(JSON.stringify(v));
  }
  function same(a, b) { return a === b || flat(a) === flat(b); }
  /** 片方だけが変えていれば、変えた方。両方なら both */
  function pick(b, m, t, both) { return same(m, b) ? t : same(t, b) ? m : both(b, m, t); }
  function mine(b, m) { return m; }
  function later(b, m, t) { return !m ? t : !t ? m : m > t ? m : t; }

  /** 名前 → 値 の入れもの */
  function map(b, m, t, both) {
    var r = {}, k, one = function (k) { var v = pick(b[k], m[k], t[k], both); if (v !== undefined) r[k] = v; };
    for (k in t) one(k);
    for (k in m) if (!has(t, k)) one(k);
    return r;
  }
  function counts(list) { var n = Object.create(null); list.forEach(function (x) { var k = flat(x); n[k] = (n[k] || 0) + 1; }); return n; }
  /** a から、b にある分を1つずつ除いた残り */
  function minus(a, b) { var n = counts(b); return a.filter(function (x) { var k = flat(x); if (!n[k]) return true; n[k]--; return false; }); }
  /** 足していくだけの一覧（積み立て、日記、支出など）。中身が同じでも、別々に足したものは両方残す */
  function pile(b, m, t, known) {
    var add = minus(m, known ? b : t), r = known ? minus(t, minus(b, m)) : t.slice();
    if (!add.length) return r;
    return r.concat(add).map(function (x, i) { return { x: x, i: i }; }).sort(function (p, q) { return p.x.t < q.x.t ? -1 : p.x.t > q.x.t ? 1 : p.i - q.i; }).map(function (p) { return p.x; });
  }
  /** 名前（key）で見分けられる一覧。並び順は、並べ替えた方に合わせる。front: 片方だけが足したものを先頭に置く */
  function list(b, m, t, key, both, front) {
    var of = function (x) { return isObj(x) ? x[key] : x; }, index = function (a) { var o = Object.create(null); a.forEach(function (x) { o[of(x)] = x; }); return o; };
    var B = index(b), M = index(m), T = index(t), seq = function (a) { return flat(a.map(of)); }, dup = function (a, o) { return Object.keys(o).length !== a.length; };
    if (dup(b, B) || dup(m, M) || dup(t, T)) return pick(b, m, t, mine);
    var first = seq(t) === seq(b) ? m : t, rest = (first === m ? t : m).filter(function (x) { return !(of(x) in (first === m ? M : T)); });
    var one = function (x) {
      var k = of(x);
      if (k in M && k in T) return [pick(B[k], M[k], T[k], both)];
      return k in B && same(B[k], x) ? [] : [x];                     // もう片方で消したもの。こちらで変えていたら残す
    };
    var all = function (a) { return a.reduce(function (r, x) { return r.concat(one(x)); }, []); };
    return front ? all(rest).concat(all(first)) : all(first).concat(all(rest));
  }

  /** 部品の設定と記録の、項目1つ。f は Core.SCHEMA の決まり */
  function field(f, type, b, m, t, known, data) {
    switch (f.t) {
      case 'md':
        if (has(MARKS, type)) return map(b, m, t, function (b, m, t) { return Math.max(m || 0, t || 0) || undefined; });
        return map(b, m, t, function (b, m, t) { var n = known ? C.tidy((m || 0) + (t || 0) - (b || 0)) : Math.max(m || 0, t || 0); return n > 0 ? n : undefined; });
      case 'mk': return map(b, m, t, f.of ? function (b, m, t) { return !m ? t : !t ? m : m.due >= t.due ? m : t; } : later);
      case 'lo': return data && has(f.of, 't') && type !== 'log' ? pile(b, m, t, known) : list(b, m, t, f.need[0], mine);
      case 'ls': return list(b, m, t, '', mine);
    }
    return pick(b, m, t, !data ? mine : f.t === 'd' ? later : f.t === 'n' ? function (b, m, t) { return Math.max(m, t); } : mine);
  }
  function fields(def, type, b, m, t, known, data) {
    var r = {}, k, unit = data && has(ONE, type) ? ONE[type] : [], cut = function (o) { return unit.map(function (k) { return o[k]; }); };
    for (k in def) if (unit.indexOf(k) < 0) r[k] = field(def[k], type, b[k], m[k], t[k], known, data);
    pick(cut(b), cut(m), cut(t), mine).forEach(function (v, i) { r[unit[i]] = v; });
    return r;
  }
  function part(b, m, t) {
    if (!b || b.type !== m.type || t.type !== m.type) return m;
    var r = {};
    ['id', 'type', 'title', 'why', 'w'].forEach(function (k) { r[k] = pick(b[k], m[k], t[k], mine); });
    r.cfg = fields(C.SCHEMA[m.type].cfg, m.type, b.cfg, m.cfg, t.cfg, true, false);
    return r;
  }
  function spec(b, m, t) {
    var r = {};
    ['title', 'emoji', 'color', 'message', 'deadline', 'first'].forEach(function (k) { r[k] = pick(b[k], m[k], t[k], mine); });
    r.small = list(b.small, m.small, t.small, '', mine);
    r.parts = list(b.parts, m.parts, t.parts, 'id', part);
    return r;
  }
  /** 動いていたタイマーが両方の画面で終わっていたら、記録は1回分にする（base の方で終わったことにしておく） */
  function settle(b, m, t) {
    b.spec.parts.forEach(function (p) {
      var d = b.data[p.id], day;
      if (p.type !== 'timer' || !d || !(d.end > 0)) return;
      day = C.ymd(new Date(d.end));
      if (![m.data[p.id], t.data[p.id]].every(function (x) { return x && x.end !== d.end && (x.log[day] || 0) - (d.log[day] || 0) > d.len - 0.01; })) return;
      d.log[day] = C.tidy((d.log[day] || 0) + d.len); b.act[day] = (b.act[day] || 0) + 1; C.feed(b, p, d.len, day);
      d.end = 0; d.left = 0;
    });
  }
  function item(b, m, t) {
    var known = !!b, r, seen = {};
    if (known) { b = copy(b); settle(b, m, t); } else b = { spec: t.spec, data: {}, act: {}, snooze: '', prev: null };
    r = { id: t.id, wish: t.wish, answers: t.answers, created: m.created < t.created ? m.created : t.created, data: {},
      act: field({ t: 'md' }, '', b.act, m.act, t.act, known, true), snooze: pick(b.snooze, m.snooze, t.snooze, later) };
    // はじめて合わせる時は、どちらが新しいか分からない。PC の画面にして、手元の画面は「前の画面に戻す」に残す
    r.spec = known ? spec(b.spec, m.spec, t.spec) : t.spec;
    r.prev = known ? pick(b.prev, m.prev, t.prev, mine) : same(m.spec, t.spec) ? t.prev : { spec: m.spec };
    r.spec.parts.concat(r.prev ? r.prev.spec.parts : []).forEach(function (p) {
      if (has(seen, p.id)) return;
      seen[p.id] = 1;
      var def = C.SCHEMA[p.type].data, of = function (o) { return has(o.data, p.id) ? C.fields(def, o.data[p.id], '') : null; }, B = of(b) || C.fields(def, {}, '');
      r.data[p.id] = fields(def, p.type, B, of(m) || B, of(t) || B, known && has(b.data, p.id) || !has(m.data, p.id) || !has(t.data, p.id), true);
    });
    return r;
  }
  /** base がない（はじめて合わせる）時は null。返すのは、検査ずみの新しい中身 */
  function states(base, m, t, today) {
    return C.cleanState(copy({ items: list(base ? base.items : [], m.items, t.items, 'id', item, true) }), today);
  }

  /** 中身を入れ替える。画面のボタンが握っている抱負や部品は、同じものを使い続ける（入れ替えた後の操作が消えないように） */
  function into(old, next) {
    var k;
    if (Array.isArray(next)) {
      var left = old.slice();
      next = next.map(function (x) {
        for (var i = 0; isObj(x) && i < left.length; i++) if (isObj(left[i]) && (x.id ? left[i].id === x.id : same(left[i], x))) return into(left.splice(i, 1)[0], x);
        return x;
      });
      old.length = 0; next.forEach(function (x) { old.push(x); });
      return old;
    }
    for (k in old) if (!has(next, k)) delete old[k];
    for (k in next) old[k] = isObj(old[k]) && isObj(next[k]) || Array.isArray(old[k]) && Array.isArray(next[k]) ? into(old[k], next[k]) : next[k];
    return old;
  }
  return { states: states, into: into, same: same, copy: copy };
})();
if (typeof module !== 'undefined') module.exports = Merge;
