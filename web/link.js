/* PC で動いているサーバー（server/app.js）とのやりとりと、ブラウザの道具 */
var Link = (function () {
  'use strict';
  function call(method, path, body) {
    return fetch('/api/' + path, { method: method, cache: 'no-store', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      return r.json().then(function (j) {
        if (r.ok) return j;
        var e = new Error(j.message || 'うまくいきませんでした'); e.code = j.code; e.data = j; throw e;
      });
    }, function () { var e = new Error('PC の抱負アプリとつながっていません'); e.code = 'away'; throw e; });
  }
  /** QR コードから来た時は、URL の合言葉を通行証に替えて、URL からは消す */
  function enter() {
    var m = /^#k=([\w-]+)$/.exec(location.hash);
    if (!m) return Promise.resolve();
    history.replaceState(null, '', location.pathname);
    return call('POST', 'enter', { key: m[1] });
  }
  function saveFile(name, text) {
    var a = document.createElement('a'), u = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
  }
  function openFile(fn, fail) {
    var i = document.createElement('input');
    i.type = 'file'; i.accept = '.json,application/json';
    i.onchange = function () { if (i.files[0]) i.files[0].text().then(fn, fail); };
    i.click();
  }
  // タイマーの間、画面を消さない。使えないブラウザでは何もしない
  var lock = null, want = false;
  function keepOn(on) {
    want = on;
    if (on && !lock && navigator.wakeLock) {
      navigator.wakeLock.request('screen').then(function (l) { lock = l; l.addEventListener('release', function () { lock = null; }); if (!want) l.release(); }, function () { /* 電池が少ない時など */ });
    } else if (!on && lock) lock.release();
  }
  return { call: call, enter: enter, saveFile: saveFile, openFile: openFile, keepOn: keepOn };
})();
