'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Claude, findClaude, cleanEnv, problem } = require('../server/claude.js');

/** 本物の代わりに fake-claude.js を動かす。プログラムの起動は遅い PC もあるので、起動が要る確認だけに使う */
async function fake(set, run, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houfu-test-')), file = path.join(dir, 'fake.json');
  fs.writeFileSync(file, JSON.stringify({ replies: [], asked: [], ...set }));
  try { return await run(new Claude({ command: [process.execPath, path.join(__dirname, 'fake-claude.js'), file], ...options }), () => JSON.parse(fs.readFileSync(file, 'utf8')).asked); }
  finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
const ask = { system: 'きまり', prompt: '「道案内」"引用" と\n改行', schema: { type: 'object' } };

test('頼む文を渡し、書きかけと答えを受け取る。鍵や道具は渡さない', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test';
  const seen = [], spec = { title: '駅前で道案内', parts: [{ id: 'a' }] };
  await fake({ replies: [{ spec }] }, async (claude, asked) => {
    assert.deepEqual(await claude.design({ ...ask, onText: t => seen.push(t) }), spec);
    assert.equal(seen.at(-1), JSON.stringify(spec)); assert(seen.length > 3);
    const [a] = asked();
    assert.equal(a.input, ask.prompt); assert.equal(a.system, ask.system); assert.deepEqual(a.env, []);
    assert.equal(a.args[a.args.indexOf('--tools') + 1], ''); assert.equal(a.args[a.args.indexOf('--setting-sources') + 1], '');
    for (const f of ['--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands']) assert(a.args.includes(f), f);
  });
  delete process.env.ANTHROPIC_API_KEY;
});

test('返事が来なければ時間切れ。やめると止まる', async () => {
  await fake({ replies: [{ hang: true }, { hang: true }] }, async claude => {
    await assert.rejects(claude.design(ask), { code: 'timeout' });
    claude.timeout = 60e3;
    const stop = new AbortController(), run = claude.design({ ...ask, signal: stop.signal });
    setTimeout(() => stop.abort(), 100);
    await assert.rejects(run, { code: 'cancelled' });
    await assert.rejects(claude.design({ ...ask, signal: stop.signal }), { code: 'cancelled' });
  }, { timeout: 400 });
});

test('ログインしているかだけを答え、メールアドレスは持たない', async () => {
  await fake({ auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'secret@example.com' } }, async claude => {
    assert.deepEqual(await claude.status(), { found: true, loggedIn: true, plan: 'Max', billed: false });
  });
  const none = new Claude({ command: null });
  assert.deepEqual(await none.status(), { found: false, loggedIn: false, plan: '', billed: false });
  await assert.rejects(none.login(), { code: 'missing' }); await assert.rejects(none.design(ask), { code: 'missing' });
  let opened;
  await new Claude({ command: ['claude'], openWindow: (c, env) => { opened = [c, env]; return true; } }).login();
  assert.deepEqual(opened[0], ['claude', 'auth', 'login', '--claudeai']);
});

test('失敗は、次に何をすればよいか分かる言葉になる', () => {
  const at = { resetsAt: Math.floor(Date.now() / 1000) + 3600 };
  for (const [result, err, code, words] of [
    [{ is_error: true, subtype: 'success', api_error_status: 429, result: "You've hit your session limit" }, '', 'limit', /ごろから、また使えます/],
    [{ is_error: true, api_error_status: 401, result: 'OAuth token has expired' }, '', 'login', /ログイン/],
    [null, 'Invalid API key · Please run /login', 'login', /ログイン/],
    [{ is_error: true, api_error_status: 529, result: 'Overloaded' }, '', 'busy', /混み合って/],
    [null, 'getaddrinfo ENOTFOUND api.anthropic.com', 'offline', /インターネット/],
    [{ subtype: 'success', stop_reason: 'refusal', result: '' }, '', 'refused', /引き受けません/],
    [{ subtype: 'error_max_structured_output_retries', is_error: true }, '', 'broken', /読み取れません/],
    [{ subtype: 'success', result: 'こんにちは' }, '', 'broken', /読み取れません/], [null, '', 'broken', /読み取れません/]
  ]) { const e = problem(result, err, at); assert.equal(e.code, code, JSON.stringify(result) + err); assert.match(e.message, words); }
  assert.equal(problem({ subtype: 'success', is_error: false, structured_output: {} }, '', null), null);
  assert.match(problem({ is_error: true, api_error_status: 429 }, '', null).message, /しばらく待って/);
});

test('Claude Code を探し、外側の設定は引き継がない', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houfu-test-')), put = p => { const f = path.join(dir, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); return f; };
  try {
    const js = put('npm/node_modules/@anthropic-ai/claude-code/cli.js'); put('npm/claude.cmd');
    const exe = put('bin/claude.exe'); put('Claude-Data/x/claude-code/2.1.9/a/claude.exe'); put('Claude-Data/x/claude-code/2.1.10/b/claude.exe');
    assert.deepEqual(findClaude({ HOUFU_CLAUDE: exe }), [exe]); assert.equal(findClaude({ HOUFU_CLAUDE: exe + 'x' }), null);
    assert.deepEqual(findClaude({ PATH: path.dirname(exe) }), [exe]); assert.deepEqual(findClaude({ Path: path.join(dir, 'npm') }), [process.execPath, js]);
    const home = os.homedir; os.homedir = () => dir;
    try { assert.match(findClaude({ PATH: '', LOCALAPPDATA: dir })[0], /2\.1\.10/); assert.equal(findClaude({ PATH: '' }), null); } finally { os.homedir = home; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(cleanEnv({ PATH: 'p', ANTHROPIC_API_KEY: 'k', CLAUDECODE: '1', CLAUDE_CODE_X: '1', CLAUDE_EFFORT: 'x', CLAUDE_CONFIG_DIR: 'c' }), { PATH: 'p', CLAUDE_CONFIG_DIR: 'c' });
});
