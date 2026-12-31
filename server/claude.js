/* Claude とのやりとり。この PC の Claude Code に頼むので、API キーは使わない。
   ログインの情報（トークンやメールアドレス）は読まない。ログインしているかどうかだけを Claude Code にたずねる。 */
'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const WINDOWS = process.platform === 'win32';
const STATUS_TTL = 60e3;

/** 画面にそのまま出せる失敗。code で次に何をすればよいかが決まる */
class ClaudeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const MESSAGES = {
  missing: 'この PC に Claude Code が見つかりません。',
  login: 'Claude にログインしていません。',
  limit: 'Claude の利用上限に達しました。',
  busy: 'Claude が混み合っています。少し待ってから、もう一度ためしてください。',
  offline: 'PC がインターネットにつながっていないようです。',
  timeout: 'Claude の返事が時間内に届きませんでした。',
  refused: 'Claude がこの抱負の画面づくりを引き受けませんでした。書き方を変えてためしてください。',
  broken: 'Claude の返事を読み取れませんでした。',
  cancelled: 'やめました。'
};
const fail = (code, detail) => new ClaudeError(code, MESSAGES[code] + (detail || ''));

// ───────── Claude Code を探す ─────────
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };

/** npm で入れた claude.cmd は長い引数を渡せないので、その中身を直接動かす */
function fromNpm(dir) {
  const pkg = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
  const exe = path.join(pkg, 'bin', 'claude.exe'), js = path.join(pkg, 'cli.js');
  return isFile(exe) ? [exe] : isFile(js) ? [process.execPath, js] : null;
}

/** Claude デスクトップアプリに入っている Claude Code。版ごとにフォルダーが変わるので、いちばん新しいものを選ぶ */
function fromDesktop(env) {
  const found = [];
  const look = root => {
    for (const version of list(root)) {
      if (!/^\d+(\.\d+)+$/.test(version)) continue;
      const dir = path.join(root, version);
      for (const exe of [path.join(dir, 'claude.exe'), ...list(dir).map(d => path.join(dir, d, 'claude.exe'))])
        if (isFile(exe)) found.push({ version: version.split('.').map(Number), exe });
    }
  };
  if (env.LOCALAPPDATA) for (const d of list(path.join(env.LOCALAPPDATA, 'Claude-Data'))) look(path.join(env.LOCALAPPDATA, 'Claude-Data', d, 'claude-code'));
  if (env.APPDATA) look(path.join(env.APPDATA, 'Claude', 'claude-code'));
  found.sort((a, b) => { for (let i = 0; i < 4; i++) { const d = (b.version[i] || 0) - (a.version[i] || 0); if (d) return d; } return 0; });
  return found.length ? [found[0].exe] : null;
}

/** 動かし方を配列で返す。見つからなければ null */
function findClaude(env = process.env) {
  if (env.HOUFU_CLAUDE) return isFile(env.HOUFU_CLAUDE) ? [env.HOUFU_CLAUDE] : null;
  for (const dir of (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    if (WINDOWS) {
      if (isFile(path.join(dir, 'claude.exe'))) return [path.join(dir, 'claude.exe')];
      if (isFile(path.join(dir, 'claude.cmd'))) { const c = fromNpm(dir); if (c) return c; }
    } else if (isFile(path.join(dir, 'claude'))) return [path.join(dir, 'claude')];
  }
  const name = WINDOWS ? 'claude.exe' : 'claude', home = os.homedir();
  for (const p of [path.join(home, '.local', 'bin', name), path.join(home, '.claude', 'local', name)]) if (isFile(p)) return [p];
  return WINDOWS ? fromDesktop(env) : null;
}

/** API キーや、外側で動いている Claude Code の設定を引き継がない。プランのログインで動かすため */
function cleanEnv(env = process.env) {
  const out = {};
  for (const k of Object.keys(env)) {
    const u = k.toUpperCase();
    if (u.startsWith('ANTHROPIC_') || (u.startsWith('CLAUDE') && u !== 'CLAUDE_CONFIG_DIR')) continue;
    out[k] = env[k];
  }
  return out;
}

const PLANS = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'Free' };

class Claude {
  /** command: 動かし方を決めておく時（試験用）。model と effort は環境変数でも変えられる */
  constructor({ command, model, effort, timeout = 240e3, openWindow } = {}) {
    this.fixed = command;
    this.model = model || process.env.HOUFU_MODEL || 'opus';
    this.effort = effort || process.env.HOUFU_EFFORT || 'low';
    this.timeout = timeout;
    this.openWindow = openWindow || openWindowFor;
    this.cache = null;
  }
  command() { return this.fixed === undefined ? findClaude() : this.fixed; }

  /** { found, loggedIn, plan, billed }。billed は、プランではなく API の料金がかかるログイン */
  async status(fresh) {
    if (!fresh && this.cache && Date.now() - this.cache.at < STATUS_TTL) return this.cache.value;
    const cmd = this.command();
    let value = { found: false, loggedIn: false, plan: '', billed: false };
    if (cmd) {
      const text = await new Promise(done => execFile(cmd[0], [...cmd.slice(1), 'auth', 'status'],
        { env: cleanEnv(), timeout: 20e3, windowsHide: true, encoding: 'utf8' }, (_e, out) => done(out || '')));
      let info = {};
      try { info = JSON.parse(text) || {}; } catch { /* 読めなければ、ログインしていない扱い */ }
      const loggedIn = info.loggedIn === true;
      value = { found: true, loggedIn, plan: loggedIn ? PLANS[String(info.subscriptionType).toLowerCase()] || '' : '', billed: loggedIn && !!info.authMethod && info.authMethod !== 'claude.ai' };
    }
    this.cache = { at: Date.now(), value };
    return value;
  }

  /** ログイン用の窓を PC に開く。入力は Claude の画面で行い、このアプリは中身を見ない */
  async login() {
    const cmd = this.command();
    if (!cmd) throw fail('missing');
    this.cache = null;
    return this.openWindow([...cmd, 'auth', 'login', '--claudeai'], cleanEnv());
  }

  /** 決まった形（schema）の答えを1つもらう。onText には書きかけの JSON が届く */
  design({ system, prompt, schema, onText, signal }) {
    const cmd = this.command();
    if (!cmd) return Promise.reject(fail('missing'));
    if (signal && signal.aborted) return Promise.reject(fail('cancelled'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houfu-'));
    const systemFile = path.join(dir, 'system.txt');
    fs.writeFileSync(systemFile, system);
    const args = [...cmd.slice(1), '-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
      '--json-schema', JSON.stringify(schema), '--system-prompt-file', systemFile, '--model', this.model, '--effort', this.effort,
      '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence'];

    return new Promise((resolve, reject) => {
      const child = spawn(cmd[0], args, { cwd: dir, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let rest = '', err = '', text = '', result = null, limit = null, stopped = '';
      const stop = why => { stopped = stopped || why; child.kill(); };
      const timer = setTimeout(() => stop('timeout'), this.timeout);
      const abort = () => stop('cancelled');
      if (signal) signal.addEventListener('abort', abort, { once: true });
      const finish = (fn, value) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', abort);
        fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
        fn(value);
      };
      const read = line => {
        let o;
        try { o = JSON.parse(line); } catch { return; }
        if (!o || typeof o !== 'object') return;
        if (o.type === 'result') result = o;
        else if (o.type === 'rate_limit_event') limit = o.rate_limit_info || null;
        else if (o.type === 'stream_event' && o.event) {
          const e = o.event;
          if (e.type === 'content_block_start' && e.content_block && e.content_block.type === 'tool_use') text = '';
          if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'input_json_delta') {
            text += e.delta.partial_json || '';
            if (onText) onText(text);
          }
        }
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', d => {
        rest += d;
        for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) read(rest.slice(0, i));
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', d => { err = (err + d).slice(-4000); });
      child.stdin.on('error', () => {});
      child.on('error', () => finish(reject, fail('missing')));
      child.on('close', () => {
        if (rest.trim()) read(rest);
        if (stopped) return finish(reject, fail(stopped));
        const e = problem(result, err, limit);
        if (e) { if (e.code === 'login') this.cache = null; return finish(reject, e); }
        finish(resolve, result.structured_output);
      });
      child.stdin.end(prompt);
    });
  }
}

/** 終わり方から、失敗の種類を見分ける。うまくいっていれば null */
function problem(r, stderr, limit) {
  if (r && !r.is_error && (!r.subtype || r.subtype === 'success')) {
    if (r.stop_reason === 'refusal') return fail('refused');
    return r.structured_output && typeof r.structured_output === 'object' ? null : fail('broken');
  }
  const status = r && r.api_error_status, said = r ? [r.result, r.subtype, ...(r.errors || [])].join(' ') : stderr;
  if (status === 429 || /(usage|session|weekly|rate|hour) limit|limit reached/i.test(said)) return fail('limit', resets(limit));
  if (status === 401 || status === 403 || /log ?in|logged|authenticat|credential|oauth|api key/i.test(said)) return fail('login');
  if (status >= 500 || /overloaded/i.test(said)) return fail('busy');
  if (/ENOTFOUND|ECONN|EAI_AGAIN|fetch failed|network|unable to connect|connection error/i.test(said)) return fail('offline');
  if (r && r.stop_reason === 'refusal') return fail('refused');
  return fail('broken');
}
function resets(limit) {
  const t = limit && Number(limit.resetsAt);
  if (!t) return 'しばらく待ってから、もう一度ためしてください。';
  const d = new Date(t * 1000), day = d.toDateString() === new Date().toDateString() ? '' : (d.getMonth() + 1) + '月' + d.getDate() + '日の';
  return day + d.getHours() + '時' + String(d.getMinutes()).padStart(2, '0') + '分ごろから、また使えます。';
}

/** 利用者が文字を打てる窓を開いて、その中で動かす。開けない時は false（画面に手順を出す） */
function openWindowFor(command, env) {
  if (!WINDOWS || command.some(a => /["%]/.test(a))) return false;
  const line = command.map(a => '"' + a + '"').join(' ');
  const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"start "Claude" ' + line + '"'],
    { env, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore', cwd: os.homedir() });
  child.on('error', () => {});
  child.unref();
  return true;
}

module.exports = { Claude, ClaudeError, findClaude, cleanEnv, problem };
