#!/usr/bin/env node
// Menandai rentang phase di docs/AUDIT_TRACKER_10000.md sebagai selesai.
// Pemakaian: node scripts/audit-mark.js <from> <to> [note]
// Format baris yang ditulis sama dengan baris selesai sebelumnya:
//   PHASE 05500: [x] Status: Pending
// Baris yang sudah [x] tidak diubah (idempoten). Note opsional ditulis
// sebagai komentar di akhir baris terakhir rentang.

const fs = require('fs');
const path = require('path');

const tracker = path.join(__dirname, '..', 'docs', 'AUDIT_TRACKER_10000.md');
const from = parseInt(process.argv[2], 10);
const to = parseInt(process.argv[3], 10);
const note = process.argv[4] || '';

if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
  console.error('pemakaian: node scripts/audit-mark.js <from> <to> [note]');
  process.exit(2);
}

const lines = fs.readFileSync(tracker, 'utf8').split('\n');
let changed = 0;
for (let n = from; n <= to; n++) {
  const idx = n; // PHASE 00001 ada di baris ke-1 → index 0? file diawali judul, jadi cari by prefix
  void idx;
}
for (let i = 0; i < lines.length; i++) {
  const m = /^PHASE (\d{5}): \[ \]/.exec(lines[i]);
  if (!m) continue;
  const n = parseInt(m[1], 10);
  if (n < from || n > to) continue;
  lines[i] = 'PHASE ' + m[1] + ': [x] Status: Pending' + (note && n === to ? ' — ' + note : '');
  changed++;
}

fs.writeFileSync(tracker, lines.join('\n'));
console.log('ditandai: ' + changed + ' phase (' + from + '-' + to + ')');
