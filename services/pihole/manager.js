'use strict';

const C = require('./config');
const { containerInfo } = require('./installer');

// containerInfo() mengembalikan { exists:false } untuk DUA kondisi yang sangat
// berbeda: container memang tidak ada, atau Docker tidak bisa dihubungi
// (dockerDown:true). Menyamakan keduanya membuat UI memberitahu operator
// "Pi-hole belum terinstal" untuk Pi-hole yang sebenarnya terpasang —
//mendorong mereka memasang ulang di atas container yang ada.
function requireInfo(info) {
  if (info.dockerDown) {
    const e = new Error('Docker tidak dapat dihubungi (' + (info.error || 'tidak diketahui') +
      '). Status Pi-hole tidak diketahui — belum tentu belum terinstal.');
    e.dockerDown = true;
    throw e;
  }
  if (!info.exists) throw new Error('Pi-hole belum terinstal');
  return info;
}

// Stop SEJUJUR-JUJURNYA.
//
// Sebelumnya `stop({t:5}).catch(() => {})` dipakai supaya idempoten, tapi efek
// sampingnya lebih buruk dari yang dimaksud: stop yang GAGAL tetap mengembalikan
// { action:'stopped' }, jadi UI/API bilang Pi-hole sudah dimatikan padahal
// container masih jalan. Pada restart, stop yang gagal diikuti start() pada
// container yang masih running -> docker balas 304 (bukan error) dan fungsi
// melaporkan 'restarted' padahal tidak ada yang di-restart.
//
// Dua kemungkinan yang BENAR-benar tidak apa-apa dipisahkan dari kegagalan:
// container sudah berhenti (balasan 304/409 atau "not running") — itu memang
// kondisi yang kita tuju. Sisanya adalah kegagalan nyata dan harus melempar.
function alreadyStopped(e) {
  const code = e && (e.statusCode ?? e.status);
  const msg = String((e && e.message) || '');
  if (code === 304 || code === 409) return true;
  return /not running|already stopped|no such container/i.test(msg);
}

async function stopContainer(docker, id) {
  try {
    await docker.getContainer(id).stop({ t: 5 });
    return { stopped: true, alreadyStopped: false };
  } catch (e) {
    if (alreadyStopped(e)) return { stopped: true, alreadyStopped: true };
    return { stopped: false, error: String((e && e.message) || 'gagal menghentikan container') };
  }
}

async function start(docker) {
  const info = requireInfo(await containerInfo(docker));
  if (info.state !== 'running') {
    await docker.getContainer(info.id).start();
    return { action: 'started' };
  }
  return { action: 'already_running' };
}

// stop + start ulang tanpa `docker restart` (FTL/s6 tidak exit clean pada kill event)
async function restart(docker) {
  const info = requireInfo(await containerInfo(docker));
  if (info.state === 'running') {
    const r = await stopContainer(docker, info.id);
    if (!r.stopped) {
      // Jangan lanjut ke start(): start() pada container yang masih running
      // hanya dibalas 304, jadi hasilnya akan melaporkan restart palsu.
      throw new Error('Gagal menghentikan Pi-hole untuk restart: ' + r.error);
    }
  }
  await docker.getContainer(info.id).start();
  return { action: 'restarted' };
}

async function stop(docker) {
  const info = requireInfo(await containerInfo(docker));
  if (info.state === 'running') {
    const r = await stopContainer(docker, info.id);
    if (!r.stopped) throw new Error('Gagal menghentikan Pi-hole: ' + r.error);
    return { action: 'stopped' };
  }
  return { action: 'stopped' };
}

module.exports = { start, restart, stop, __test: { stopContainer, alreadyStopped, requireInfo } };
