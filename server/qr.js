/* QR コード（型番 1〜6・誤り訂正 M・バイトモード）。スマホで開く URL を載せるのに要る分だけ */
'use strict';
// 型番ごとの [コード語の総数, ブロック数, 1ブロックの誤り訂正コード語数]。M の型番 1〜6 は、どのブロックも同じ長さ
const VERSIONS = [null, [26, 1, 10], [44, 1, 16], [70, 1, 26], [100, 2, 18], [134, 2, 24], [172, 4, 16]];

function mul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >> 7) * 0x11D); z ^= ((y >> i) & 1) * x; }
  return z;
}
function divisor(n) {
  const r = new Array(n).fill(0); r[n - 1] = 1;
  for (let i = 0, root = 1; i < n; i++, root = mul(root, 2))
    for (let j = 0; j < n; j++) { r[j] = mul(r[j], root); if (j + 1 < n) r[j] ^= r[j + 1]; }
  return r;
}
function remainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, f); }); }
  return r;
}
function codewords(bytes, [total, blocks, ecc]) {
  const size = total - blocks * ecc, bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8));
  put(0, Math.min(4, size * 8 - bits.length)); put(0, (8 - bits.length % 8) % 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xEC; data.length < size; pad ^= 0xEC ^ 0x11) data.push(pad);
  const n = size / blocks, div = divisor(ecc), rows = Array.from({ length: blocks }, (_, i) => data.slice(i * n, i * n + n));
  const fixes = rows.map(r => remainder(r, div)), out = [];
  for (let i = 0; i < n; i++) rows.forEach(r => out.push(r[i]));
  for (let i = 0; i < ecc; i++) fixes.forEach(r => out.push(r[i]));
  return out;
}
const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2
];
function format(set, size, mask) {
  let rem = mask;                                                    // 誤り訂正 M の印は 0
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  const bits = (mask << 10 | rem) ^ 0x5412, bit = i => ((bits >> i) & 1) === 1;
  for (let i = 0; i < 6; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}
function penalty(m) {
  const size = m.length, lines = [...m, ...m.map((_, x) => m.map(r => r[x]))];
  let score = 0, dark = 0;
  for (const line of lines) {
    for (let i = 1, run = 1; i <= size; i++) { if (i < size && line[i] === line[i - 1]) run++; else { if (run >= 5) score += run - 2; run = 1; } }
    const s = line.map(v => v ? 1 : 0).join('');
    for (const p of ['10111010000', '00001011101']) for (let i = s.indexOf(p); i >= 0; i = s.indexOf(p, i + 1)) score += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y][x]) dark++;
    if (y && x && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) score += 3;
  }
  const total = size * size;
  return score + (Math.floor((Math.abs(dark * 20 - total * 10) + total - 1) / total) - 1) * 10;
}

/** 文字列を QR コードにして、行ごとの true（黒）の表を返す。余白は含まない */
function encode(text) {
  const bytes = [...Buffer.from(text, 'utf8')], v = VERSIONS.findIndex(q => q && bytes.length + 2 <= q[0] - q[1] * q[2]);
  if (v < 0) throw new Error('QR コードにするには長すぎます');
  const size = v * 4 + 17, base = Array.from({ length: size }, () => new Array(size).fill(false)), fixed = base.map(r => r.slice());
  const setter = m => (x, y, on) => { m[y][x] = on; fixed[y][x] = true; };
  const set = setter(base);
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
    }
  if (v > 1) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(size - 7 + dx, size - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  format(set, size, 0);
  const data = codewords(bytes, VERSIONS[v]);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let n = 0; n < size; n++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - n : n;
      if (!fixed[y][x] && i < data.length * 8) { base[y][x] = ((data[i >> 3] >> (7 - (i & 7))) & 1) === 1; i++; }
    }
  }
  let best = null;
  MASKS.forEach((test, k) => {
    const m = base.map((r, y) => r.map((on, x) => !fixed[y][x] && test(x, y) === 0 ? !on : on));
    format(setter(m), size, k);
    const score = penalty(m);
    if (!best || score < best.score) best = { score, m };
  });
  return best.m;
}
/** 画面で描く形。余白4つ分を含む一辺の長さと、黒いますの path */
function drawing(text) {
  const m = encode(text);
  return { size: m.length + 8, d: m.map((r, y) => r.map((on, x) => on ? 'M' + (x + 4) + ',' + (y + 4) + 'h1v1h-1z' : '').join('')).join('') };
}
module.exports = { encode, drawing };
