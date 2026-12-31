/* 起動: node server/start.js [--port 5311] [--data フォルダー] [--open] */
'use strict';
const path = require('node:path');
const { parseArgs } = require('node:util');
const { spawn } = require('node:child_process');
const { createApp } = require('./app.js');

const { values: arg } = parseArgs({ options: { port: { type: 'string' }, data: { type: 'string' }, open: { type: 'boolean' } } });
const port = Number(arg.port || process.env.PORT || 5311);
const app = createApp({ dir: path.resolve(arg.data || process.env.HOUFU_DATA || path.join(__dirname, '..', 'data')) });

app.listen(port).then(p => {
  const url = 'http://127.0.0.1:' + p + '/';
  console.log('抱負: ' + url + '  （Ctrl+C で終わる）');
  if (!arg.open) return;
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}, e => {
  console.error(e.code === 'EADDRINUSE' ? 'ポート ' + port + ' はほかで使われています。--port で別の番号にしてください。' : e);
  process.exit(1);
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { app.close().finally(() => process.exit(0)); });
