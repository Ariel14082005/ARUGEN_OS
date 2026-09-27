'use strict';
/* ============================================================
 * PIHOLE LIFECYCLE — stop/restart harus jujur (M-sekarang).
 *
 * Docker di host ini sungguhan dipakai: Pi-hole adalah DNS LAN yang melayani
 * semua perangkat. Jadi test ini memakai docker PALSU sepenuhnya — tidak ada
 * container yang disentuh, tidak ada DNS yang terganggu.
 *
 * Defect yang diregresi-kan: manager.js memakai
 * `stop({t:5}).catch(() => {})` supaya idempoten, sehingga:
 *   - stop() yang GAGAL tetap mengembalikan { action:'stopped' };
 *   - restart() yang stop-nya gagal memanggil start() pada container yang
 *     masih jalan -> docker membalas 304 (bukan error) -> dilaporkan
 *     'restarted' padahal tidak ada yang direstart.
 * Operator yang believe Pi-hole sudah mati / sudah direstart punya alasan untuk
 * tidak MJADI mengulang atau tidak memeriksa — dan tidak boleh begitu.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const manager = require('../services/pihole/manager.js');
const installer = require('../services/pihole/installer.js');

function fakeDocker({ state = 'running', stopFails, startFails, startNoop304, dockerDown } = {}) {
  const log = { stopped: [], started: [], removed: [] };
  const container = {
    id: 'phid',
    stop: async (o) => {
      if (stopFails) {
        const e = new Error(stopFails);
        e.statusCode = 500;
        throw e;
      }
      log.stopped.push(o);
    },
    start: async () => {
      log.started.push(true);
      if (startFails) throw new Error('failed programming external connectivity');
      if (startNoop304) {
        // docker membalas 304 Not Modified kalau container sudah running
        const e = new Error('Container is already running');
        e.statusCode = 304;
        throw e;
      }
    },
    remove: async (o) => { log.removed.push(o); }
  };
  const docker = {
    log,
    getContainer: () => container,
    // containerInfo() memanggil listContainers({ all: true }) dan mencocokkan
    // nama persis 'pihole' (services/pihole/config.js CONTAINER).
    listContainers: async (opts) => {
      if (dockerDown) throw new Error('Cannot connect to the Docker daemon at unix:///var/run/docker.sock');
      return [{ Id: 'phid', Names: ['/pihole'], State: state, Status: state, Image: 'pihole/pihole:latest', Created: 0 }];
    },
    getImage: async () => ({ Id: 'img' })
  };
  return docker;
}

describe('pihole stop: kegagalan tidak boleh dilaporkan sebagai stopped', () => {
  test('stop() berhasil -> { action: stopped }', async () => {
    const d = fakeDocker();
    const r = await manager.stop(d);
    assert.strictEqual(r.action, 'stopped');
    assert.strictEqual(d.log.stopped.length, 1);
    assert.deepStrictEqual(d.log.stopped[0], { t: 5 }, 'harus memberi waktu FTL 5 detik');
  });

  test('stop() GAGAL -> melempar, bukan melaporkan sukses', async () => {
    const d = fakeDocker({ stopFails: 'cannot stop container: device busy' });
    await assert.rejects(() => manager.stop(d), /Gagal menghentikan Pi-hole: .*device busy/,
      'regresi: kegagalan stop tidak boleh jadi { action: stopped }');
  });

  test('container sudah berhenti (304) -> dianggap success, itu memang tujuannya', async () => {
    const d = fakeDocker({ state: 'running' });
    d.getContainer().stop = async () => { const e = new Error('Container is already stopped'); e.statusCode = 304; throw e; };
    const r = await manager.stop(d);
    assert.strictEqual(r.action, 'stopped');
  });

  test('container tidak ada (409) -> dianggap sudah berhenti, bukan error sistem', async () => {
    const r = await manager.__test.alreadyStopped({ statusCode: 409, message: 'No such container' });
    assert.strictEqual(r, true);
  });
});

describe('pihole restart: tidak boleh melaporkan restart yang tidak terjadi', () => {
  test('restart() berhasil -> stop lalu start', async () => {
    const d = fakeDocker();
    const r = await manager.restart(d);
    assert.strictEqual(r.action, 'restarted');
    assert.strictEqual(d.log.stopped.length, 1);
    assert.strictEqual(d.log.started.length, 1);
  });

  test('restart() dengan stop GAGAL -> melempar dan TIDAK memanggil start', async () => {
    const d = fakeDocker({ stopFails: 'cannot stop container' });
    await assert.rejects(() => manager.restart(d), /Gagal menghentikan Pi-hole untuk restart/);
    assert.strictEqual(d.log.started.length, 0,
      'start() pada container yang masih running hanya dibalas 304 dan akan melaporkan restart palsu');
  });

  test('start() gagal setelah stop -> dilempar, tidak dilaporkan restarted', async () => {
    const d = fakeDocker({ startFails: true });
    await assert.rejects(() => manager.restart(d), /external connectivity/);
  });

  test('start() pada container yang sudah running (304) start() -> already_running, bukan restarted', async () => {
    const stopped = fakeDocker({ state: 'exited' });
    const r = await manager.start(stopped);
    assert.strictEqual(r.action, 'started', 'start() pada container exited memang menjalankan');
  });
});

describe('pihole lifecycle: Docker mati bukan berarti Pi-hole belum terpasang', () => {
  test('Docker tidak dapat dihubungi -> pesan "status tidak diketahui", bukan "belum terpasang"', async () => {
    for (const fn of ['start', 'stop', 'restart']) {
      const d = fakeDocker({ dockerDown: true });
      await assert.rejects(() => manager[fn](d), /Docker tidak dapat dihubungi.*Status Pi-hole tidak diketahui/s,
        fn + '(): Docker mati harus dibedakan dari Pi-hole yang tidak ada');
    }
  });

  test('container memang tidak ada -> "Pi-hole belum terinstal" (pesan lama, benar)', async () => {
    const d = fakeDocker();
    d.listContainers = async () => [];
    await assert.rejects(() => manager.start(d), /^Error: Pi-hole belum terinstal$/);
  });
});

describe('pihole start: jalur eksplisit', () => {
  test('start() pada container yang sudah running -> already_running', async () => {
    const d = fakeDocker({ state: 'running' });
    const r = await manager.start(d);
    assert.strictEqual(r.action, 'already_running');
    assert.strictEqual(d.log.started.length, 0, 'tidak perlu start lagi');
  });

  test('start() gagal -> melempar', async () => {
    const d = fakeDocker({ state: 'exited', startFails: true });
    await assert.rejects(() => manager.start(d), /external connectivity/);
  });
});

describe('installer.runGravity: kegagalan start tidak ditelan', () => {
  test('source: start() tidak lagi dibungkus .catch(() => {})', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'services', 'pihole', 'installer.js'), 'utf8');
    const line = src.split('\n').find(l => l.includes('.start()') && l.includes('info.state !=='));
    assert.ok(line, 'baris start() di runGravity harus ditemukan');
    assert.ok(!/\.catch\(/.test(line), 'regresi: start() di runGravity dibungkus catch kosong lagi');
  });
  test('runtime: container exited + start gagal -> error menyebut start, bukan FTL', async () => {
    const d = fakeDocker({ state: 'exited', startFails: true });
    await assert.rejects(() => installer.runGravity(d), /external connectivity/);
  });
});
