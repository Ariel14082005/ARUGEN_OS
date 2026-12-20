'use strict';
/* ============================================================
 * MOUNT GUARD (v5.8.0, Phase 18)
 * Validasi target mount/unmount: hanya /mnt | /media, tolak path
 * sistem (/), /etc, /root, traversal, dan symlink keluar area.
 * ============================================================ */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mm = require('../services/mounts');

test('target valid: /mnt/usb1, /media/hdd diterima', () => {
  assert.strictEqual(mm.validateMountTarget('/mnt/usb1'), '/mnt/usb1');
  assert.strictEqual(mm.validateMountTarget('/media/hdd'), '/media/hdd');
  assert.strictEqual(mm.validateMountTarget('/mnt/deep/nested/dir'), '/mnt/deep/nested/dir');
});

test('root & path sistem ditolak', () => {
  for (const bad of ['/', '/etc', '/etc/passwd', '/root', '/usr', '/boot', '/var', '/home', '/opt', '/proc', '/sys', '/dev', '/bin']) {
    assert.throws(() => mm.validateMountTarget(bad), /dilindungi|diizinkan/, 'harus tolak: ' + bad);
  }
});

test('relatif & traversal ditolak', () => {
  for (const bad of ['mnt/usb', 'usb1', '/mnt/../etc', '/mnt/../../etc', '/media/x/../../../etc']) {
    assert.throws(() => mm.validateMountTarget(bad), /absolut|Traversal|dilindungi/, 'harus tolak: ' + bad);
  }
});

test('symlink keluar dari /mnt ditolak', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mnt-guard-'));
  try {
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    const link = path.join(root, 'link');
    fs.symlinkSync(outside, link);
    // symlink yang menunjuk keluar area mount wajib ditolak
    // (realpath di luar /mnt|/media -> ditolak, apa pun pesannya)
    assert.throws(() => mm.validateMountTarget(link), /diizinkan|symlink|dilindungi/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('device: block device valid diterima, lainnya ditolak', () => {
  assert.strictEqual(mm.validateDevice('/dev/sda1'), '/dev/sda1');
  assert.strictEqual(mm.validateDevice('/dev/nvme0n1p2'), '/dev/nvme0n1p2');
  assert.strictEqual(mm.validateDevice('/dev/mmcblk0p1'), '/dev/mmcblk0p1');
  for (const bad of ['', '/dev/sda1;reboot', '/dev/', 'sda1', '/', '/dev/vda; touch /x', null]) {
    assert.throws(() => mm.validateDevice(bad), /tidak valid/, 'harus tolak: ' + bad);
  }
});

test('fstype: ext4/vfat/exfat/ntfs diterima, code injection ditolak', () => {
  assert.strictEqual(mm.validateFsType('ext4'), 'ext4');
  assert.strictEqual(mm.validateFsType(null), 'auto');
  assert.strictEqual(mm.validateFsType(''), 'auto');
  for (const bad of ['ext4; rm -rf /', 'foo', 'auto;reboot']) {
    assert.throws(() => mm.validateFsType(bad), /tidak didukung/, 'harus tolak: ' + bad);
  }
});
