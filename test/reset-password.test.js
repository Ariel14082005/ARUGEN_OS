'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'reset-password.js');

function run(args, env = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000
  });
}

function tmpData() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-pw-'));
  return { dir: d, usersDir: path.join(d, 'app_data', 'auth') };
}

test('default: user root, password root123 -> mustChangePassword true', () => {
  const { dir, usersDir } = tmpData();
  try {
    const r = run([], { ARUGEN_DATA_DIR: dir });
    assert.strictEqual(r.status, 0, r.stderr);
    const file = path.join(usersDir, 'users.json');
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const u = d.users.find(x => x.username === 'root');
    assert.ok(u, 'user root harus dibuat');
    assert.strictEqual(u.role, 'admin');
    assert.strictEqual(u.mustChangePassword, true);
    assert.ok(bcrypt.compareSync('root123', u.hash), 'hash harus cocok root123');
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(usersDir).mode & 0o777, 0o700);
    assert.ok(!r.stdout.includes('root123') && !r.stderr.includes('root123'), 'password tidak boleh tercetak');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('custom user/password -> mustChangePassword false, user lama dipertahankan', () => {
  const { dir, usersDir } = tmpData();
  try {
    const file = path.join(usersDir, 'users.json');
    fs.mkdirSync(usersDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ users: [{ username: 'admin', role: 'admin', hash: 'x' }] }));
    const r = run(['budi', 'RahasiaKuat99'], { ARUGEN_USERS_DIR: usersDir });
    assert.strictEqual(r.status, 0, r.stderr);
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(d.users.find(x => x.username === 'admin'), 'user admin lama tetap ada');
    const u = d.users.find(x => x.username === 'budi');
    assert.strictEqual(u.mustChangePassword, false);
    assert.ok(bcrypt.compareSync('RahasiaKuat99', u.hash));
    assert.ok(!r.stdout.includes('RahasiaKuat99'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reset ulang user yang sama mengganti hash', () => {
  const { dir, usersDir } = tmpData();
  try {
    assert.strictEqual(run(['root', 'PertamaPass1'], { ARUGEN_USERS_DIR: usersDir }).status, 0);
    assert.strictEqual(run(['root', 'KeduaPass2'], { ARUGEN_USERS_DIR: usersDir }).status, 0);
    const d = JSON.parse(fs.readFileSync(path.join(usersDir, 'users.json'), 'utf8'));
    const roots = d.users.filter(x => x.username === 'root');
    assert.strictEqual(roots.length, 1, 'tidak boleh duplikat');
    assert.ok(bcrypt.compareSync('KeduaPass2', roots[0].hash));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('input tidak valid ditolak', () => {
  const { dir, usersDir } = tmpData();
  try {
    assert.notStrictEqual(run(['bad user!', 'Password123'], { ARUGEN_USERS_DIR: usersDir }).status, 0);
    assert.notStrictEqual(run(['root', 'pendek'], { ARUGEN_USERS_DIR: usersDir }).status, 0);
    assert.ok(!fs.existsSync(path.join(usersDir, 'users.json')), 'tidak boleh menulis bila gagal');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
