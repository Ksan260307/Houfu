/* PC の「抱負」との同期の段取り。通信は o.ask、合わせ方は Merge に任せる。
   o: { ask(頼み) → 返事, state() 今の中身, keep() 保存, changed() 描き直し, today() } */
var Sync = (function () {
  'use strict';
  var C = typeof Core !== 'undefined' ? Core : require('./core.js'), M = typeof Merge !== 'undefined' ? Merge : require('../../../web/merge.js');
  function name() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }
  function make(o) {
    /* base: 前に PC と同じだった時の中身。sent: 送ったが、届いたか分からない保存。記録と同じファイルに入れて、ずれないようにする */
    var L = clear(), going = null, more = false;
    function clear() { return { me: name(), rev: '', base: null, sent: null }; }
    function clean(s) { return { v: 1, items: C.cleanState(s, o.today()).items }; }
    function mine() { return { v: 1, items: o.state().items }; }

    function take(r) {
      var theirs = r.state ? clean(r.state) : null, next, moved;
      // got が空なら、PC の「抱負」が開き直されて番号を忘れている。中身で見分ける
      if (L.sent && (r.got === L.sent.no || !r.got && theirs && M.same(theirs, L.sent.state))) L.base = L.sent.state;
      L.sent = null;
      if (theirs) {
        next = M.states(L.base, mine(), theirs, o.today()).items;
        moved = !M.same(next, mine().items);
        M.into(o.state().items, next);
        L.base = theirs;
      }
      L.rev = r.rev; o.keep();
      if (moved) o.changed();
    }
    function push(left) {
      if (L.base && M.same(mine(), L.base)) return;
      var sent = L.sent = { no: name(), state: M.copy(mine()) };
      o.keep();
      return o.ask({ me: L.me, rev: L.rev, no: sent.no, state: sent.state }).then(function (r) {
        L.base = sent.state; L.rev = r.rev; L.sent = null; o.keep();
        return push(left);                                          // 送っている間に進んだ分
      }, function (e) {
        if (e.kind !== 'conflict') throw e;
        L.sent = null; take(e.data);
        if (left > 0) return push(left - 1);
      });
    }
    function run() {
      if (going) { more = true; return going; }
      more = false;
      going = o.ask({ me: L.me, rev: L.rev }).then(function (r) { take(r); return push(4); });
      going = going.then(function () { going = null; if (more) return run(); }, function (e) { going = null; more = false; throw e; });
      return going;
    }
    return {
      run: run,
      dump: function () { return L; },
      load: function (raw) {
        L = clear();
        if (!raw || typeof raw !== 'object' || typeof raw.me !== 'string') return;
        try {
          L.base = raw.base ? clean(raw.base) : null;
          L.sent = raw.sent ? { no: String(raw.sent.no), state: clean(raw.sent.state) } : null;
          L.me = raw.me; L.rev = String(raw.rev || '');
        } catch (e) { L = clear(); }
      },
      reset: function () { L = clear(); }
    };
  }
  return { make: make };
})();
if (typeof module !== 'undefined') module.exports = Sync;
