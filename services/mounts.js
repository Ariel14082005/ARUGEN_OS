'use strict';
/* ============================================================
 * STORAGE MOUNT GUARD (v5.8.0, Phase 18)
 * Validasi murni (tanpa subproses) untuk mount/unmount:
 * - target wajib path absolut di bawah /mnt atau /media (USB/HDD eksternal)
 * - realpath target (bila ada) tidak boleh keluar dari root yang diizinkan
 * - device wajib /dev/sdX, /dev/nvmeXnY, /dev/mmcblkX (bukan root device host)
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ALLOWED_MOUNT_ROOTS = ['/mnt', '/media'];
const DEVICE_RE = /^\/dev\/(sd[a-z][0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?|mmcblk[0-9]+(p[0-9]+)?|vd[a-z][0-9]*)$/;
const FS_TYPES = new Set(['ext4', 'ext3', 'ext2', 'xfs', 'btrfs', 'vfat', 'exfat', 'ntfs', 'ntfs3']);

/** Tolak /, /etc, /root, /boot, /usr, ... dan path sistem lainnya. */
function isProtectedPath(p) {
  const n = path.posix.normalize(String(p || ''));
  if (!n.startsWith('/')) return true;
  if (n === '/') return true;
  const prot = ['/etc', '/root', '/boot', '/usr', '/bin', '/sbin', '/lib', '/proc', '/sys', '/dev', '/var', '/home', '/opt', '/run'];
  return prot.some(x => n === x || n.startsWith(x + '/'));
}

/** Resolve realpath komponen yang sudah ada (target mount boleh belum ada). */
function realTarget(p) {
  let cur = path.posix.normalize(p);
  const rest = [];
  for (let i = 0; i < 64; i++) {
    try { return path.posix.join(fs.realpathSync(cur), ...rest.slice().reverse()); }
    catch {
      const parent = path.posix.dirname(cur);
      if (parent === cur) return path.posix.join(cur, ...rest.slice().reverse());
      rest.push(path.posix.basename(cur));
      cur = parent;
    }
  }
  throw new Error('realpath terlalu dalam');
}

/** Validasi target mount/unmount; kembalikan path ternormalisasi atau lempar error. */
function validateMountTarget(p) {
  if (typeof p !== 'string' || !p.startsWith('/')) throw new Error('Target wajib path absolut');
  if (p.split('/').includes('..')) throw new Error('Traversal tidak diizinkan');
  const n = path.posix.normalize(p);
  if (isProtectedPath(n)) throw new Error('Path sistem dilindungi: ' + n);
  if (!ALLOWED_MOUNT_ROOTS.some(r => n === r || n.startsWith(r + '/'))) {
    throw new Error('Mount hanya diizinkan di /mnt atau /media');
  }
  const real = realTarget(n);
  if (!ALLOWED_MOUNT_ROOTS.some(r => real === r || real.startsWith(r + '/'))) {
    throw new Error('Symlink keluar dari area mount: ' + real);
  }
  return n;
}

/** Validasi device block (root device host selalu ditolak). */
function validateDevice(d) {
  if (typeof d !== 'string' || !DEVICE_RE.test(d)) throw new Error('Device tidak valid (contoh: /dev/sda1)');
  return d;
}

function validateFsType(t) {
  if (t == null || t === '') return 'auto';
  if (!FS_TYPES.has(t)) throw new Error('Filesystem tidak didukung: ' + t);
  return t;
}

module.exports = { validateMountTarget, validateDevice, validateFsType, isProtectedPath, ALLOWED_MOUNT_ROOTS };
