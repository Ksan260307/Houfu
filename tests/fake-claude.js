/* 試験用の、にせの Claude Code。設定ファイルに書いた返事を、本物と同じ形（stream-json）で返す */
'use strict';
const fs = require('node:fs');
const [file, ...args] = process.argv.slice(2);
const set = JSON.parse(fs.readFileSync(file, 'utf8'));
const save = () => fs.writeFileSync(file, JSON.stringify(set));
if (args[0] === 'auth') {
  console.log(JSON.stringify(set.auth || { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro', email: 'secret@example.com' }));
  process.exit(0);
}
let input = '';
process.stdin.setEncoding('utf8').on('data', d => { input += d; }).on('end', async () => {
  const reply = set.replies.shift() || { error: 'もう返事がありません' };
  set.asked.push({ args, input, system: fs.readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8'), env: Object.keys(process.env).filter(k => /^(ANTHROPIC_|CLAUDE)/i.test(k) && k !== 'CLAUDE_CONFIG_DIR') });
  save();
  const out = o => process.stdout.write(JSON.stringify(o) + '\n');
  out({ type: 'system', subtype: 'init' });
  if (reply.hang) return setInterval(() => {}, 1000);
  if (reply.raw) return process.stdout.write(reply.raw);
  if (reply.limit) out({ type: 'rate_limit_event', rate_limit_info: { resetsAt: reply.limit } });
  if (reply.result) return out({ type: 'result', ...reply.result });
  if (reply.error) { process.stderr.write(reply.error); process.exitCode = 1; return; }
  const text = JSON.stringify(reply.spec), n = Math.ceil(text.length / 12);
  out({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'StructuredOutput' } } });
  for (let i = 0; i < text.length; i += n) {
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: text.slice(i, i + n) } } });
    if (reply.slow) await new Promise(r => setTimeout(r, reply.slow));
  }
  out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', structured_output: reply.spec });
});
