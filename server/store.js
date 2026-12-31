/* 抱負と記録の保存。data フォルダーの中だけに書く */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Core = require('../web/core.js');

const KEEP_DAYS = 14;
const today = () => Core.ymd(new Date());

/** 途中で電源が切れても前の分が残るように、別のファイルに書き終えてから入れ替える */
function writeFile(file, text) {
  const tmp = file + '.tmp', f = fs.openSync(tmp, 'w');
  try { fs.writeSync(f, text); fs.fsyncSync(f); } finally { fs.closeSync(f); }
  fs.renameSync(tmp, file);
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
/** 版の印。中身から作るので、サーバーを立ち上げ直しても同じ中身なら同じになる */
const mark = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'houfu.json');
    this.old = path.join(dir, 'houfu.bak.json');
    fs.mkdirSync(dir, { recursive: true });
    this.notice = '';
    this.by = this.before = '';                                      // 最後に保存した画面と、その画面が持っていた版
    this.took = new Map();                                           // 画面ごとの、最後に受け取った保存の番号
    this.load();
  }
  load() {
    const read = file => { try { return Core.cleanState(JSON.parse(fs.readFileSync(file, 'utf8')), today()); } catch { return null; } };
    const exists = fs.existsSync(this.file);
    let state = exists ? read(this.file) : null;
    if (!state) {
      state = read(this.old);
      if (exists) {                                                  // 読めない保存は消さずに、別の名前で残す
        fs.renameSync(this.file, path.join(this.dir, 'houfu.broken-' + Date.now() + '.json'));
        this.notice = state ? '保存データが壊れていたので、1つ前の保存から戻しました' : '保存データを読めませんでした。壊れた分は data フォルダーに残してあります';
      }
    }
    this.set(state || Core.empty());
  }
  set(state) { this.state = state; this.text = JSON.stringify(state); this.rev = mark(this.text); }

  /** 画面が持っている版（rev）が今の版と同じ時だけ書く。違えば false。
      by は画面ごとの名札。返事だけ届かなかった保存のやり直しと、ほかの画面がたまたま同じ操作をした保存とを見分ける。
      no は保存の番号。返事が届かなかった画面は、took を見て、届いていたかを知る */
  save(raw, rev, by = '', no = '') {
    const state = Core.cleanState(raw, today()), text = JSON.stringify(state), same = mark(text) === this.rev;
    const again = by && by === this.by && rev === this.before;             // 前の保存の返事を受け取っていない画面から
    if (rev !== this.rev && !again && !(same && !this.by)) return false;
    const done = () => { Object.assign(this, { by, before: rev }); this.took.delete(by); if (by && no) this.took.set(by, no); if (this.took.size > 100) this.took.delete(this.took.keys().next().value); return true; };
    if (same) return done();
    if (fs.existsSync(this.file)) { this.daily(); fs.copyFileSync(this.file, this.old); }
    writeFile(this.file, text);
    this.set(state);
    return done();
  }
  /** その日の最初の保存の前に、前の日までの分を残す */
  daily() {
    const dir = path.join(this.dir, 'backup'), file = path.join(dir, 'houfu-' + today() + '.json');
    if (fs.existsSync(file)) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(this.file, file);
    const mine = fs.readdirSync(dir).filter(n => /^houfu-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
    for (const n of mine.slice(0, -KEEP_DAYS)) fs.unlinkSync(path.join(dir, n));
  }
}

module.exports = { Store, writeFile, readJson };
