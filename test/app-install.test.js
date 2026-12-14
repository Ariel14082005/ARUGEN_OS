'use strict';
/* ============================================================
 * APP INSTALL — jalur gagal pull/create/start.
 *
 * Modul services/appstore/install.js diberi seam `docker` yang di-inject,
 * sehingga test ini TIDAK PERNAH menyentuh Docker sungguhan, tidak menarik
 * image, dan tidak membuat container. Yang diuji adalah perilaku pelaporan
 * dan pembersihan pada saat gagal.
 *
 * Defect yang diregresi-kan: versi dalam server.js memakai
 * `followProgress(stream, onFinished, () => {})`. Callback error-nya kosong,
 * jadi pull yang gagal DI TENGAH JALUR tidak pernah menjawab request —
 * frontend menggantung tanpa pesan. Test "pull gagal di tengah jalur"
 * persis kasus yang hilang itu.
 * ============================================================ */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const { runInstall, settleOnce } = require('../services/appstore/install.js');

// Docker palsu: pull bisa gagal langsung, atau stream-nya yang error di tengah.
function fakeDocker(opts = {}) {
  const state = { pulled: false, created: null, removed: [], started: false };
  const container = {
    id: 'cid-' + (opts.name || 'x'),
    start: async () => {
      if (opts.startFails) throw new Error('driver failed programming external connectivity');
      state.started = true;
    },
    remove: async (o) => { state.removed.push(o); }
  };
  const docker = {
    state,
    pull(name, cb) {
      state.pulled = name;
      if (opts.pullFails) return cb(new Error('manifest unknown'));
      cb(null, { fake: 'stream' });
    },
    modem: {
      followProgress(stream, onFinished, onProgress) {
        // Tanda tangan dockerode SEBENARNYA: onFinished(err, output) saat stream
        // selesai, onProgress(obj) tiap baris JSON progres.
        if (opts.progressFires) onProgress({ status: 'Pulling fs layer' }); // tidak boleh menyelesaikan install
        if (opts.streamFails) return onFinished(new Error('unexpected EOF'));
        if (opts.bothFire) { onFinished(); onFinished(new Error('late stream error')); return; }
        onFinished(null, []);
      }
    },
    createContainer: async (o) => {
      if (opts.createFails) throw new Error('No such image');
      state.created = o;
      return container;
    },
    getContainer: (id) => ({ remove: container.remove })
  };
  return docker;
}

const OPTS = {
  imageName: 'demo/img:1.2.3',
  containerName: 'arugen-demo',
  env: ['A=1'],
  binds: ['/tmp/x:/data'],
  hostConfig: { PortBindings: { '80/tcp': [{ HostPort: '8088' }] } }
};

describe('app install — kegagalan dilaporkan, tidak ditelan', () => {
  test('sukses → ok, container tercipta & start, Binds diteruskan', async () => {
    const d = fakeDocker({ name: 'ok' });
    const r = await runInstall(d, OPTS);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.name, 'arugen-demo');
    assert.strictEqual(d.state.pulled, 'demo/img:1.2.3');
    assert.ok(d.state.created, 'container harus dibuat');
    assert.deepStrictEqual(d.state.created.HostConfig.Binds, ['/tmp/x:/data']);
    assert.deepStrictEqual(d.state.created.HostConfig.PortBindings, { '80/tcp': [{ HostPort: '8088' }] });
    assert.strictEqual(d.state.created.HostConfig.RestartPolicy.Name, 'unless-stopped');
    assert.strictEqual(d.state.started, true);
  });

  test('pull gagal langsung → ok:false phase pull, pesan diteruskan', async () => {
    const r = await runInstall(fakeDocker({ pullFails: true }), OPTS);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.phase, 'pull');
    assert.match(r.error, /manifest unknown/);
  });

  test('pull gagal DI TENGAH JALUR → tetap dijawab (regresi callback kosong)', async () => {
    const r = await runInstall(fakeDocker({ streamFails: true }), OPTS);
    assert.strictEqual(r.ok, false, 'tidak boleh menggantung / sukses palsu');
    assert.strictEqual(r.phase, 'pull');
    assert.match(r.error, /unexpected EOF/);
  });

  test('createContainer gagal → ok:false phase create', async () => {
    const r = await runInstall(fakeDocker({ createFails: true }), OPTS);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.phase, 'create');
    assert.match(r.error, /No such image/);
  });

  test('start gagal → container yang sudah tercipta DIHAPUS (nama tidak tertahan)', async () => {
    const d = fakeDocker({ startFails: true, name: 'st' });
    const r = await runInstall(d, OPTS);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.phase, 'start');
    assert.match(r.error, /external connectivity/);
    assert.strictEqual(d.state.removed.length, 1, 'container yatim harus dihapus agar retry tidak "name already in use"');
    assert.deepStrictEqual(d.state.removed[0], { force: true });
  });

  test('error yang telat tidak menghapus container yang sudah jalan', async () => {
    // dockerode tidak memanggil onFinished dua kali untuk satu stream, tapi
    // bila terjadi, container yang sudah start TIDAK boleh ikut terhapus:
    // menghapus working install demi error yang sudah basi lebih merusak.
    const d = fakeDocker({ bothFire: true });
    const r = await runInstall(d, OPTS);
    // Hasil pertama sudah final; jangan menunggu kerja async di belakangnya
    // (start/cleanup) karena test tidak menjanjikan apa pun tentang itu.
    assert.strictEqual(d.state.removed.length, 0, 'container yang start tidak boleh dihapus');
    assert.strictEqual(d.state.started, true, 'container harus tetap jalan');
    // Hasilnya satu nilai yang settled (tidak menggantung, tidak dobel).
    assert.ok(r && typeof r.ok === 'boolean', 'harus satu hasil yang definite');
  });

  test('progres pull TIDAK menyelesaikan install dengan gagal (regresi onProgress vs onFinished)', async () => {
    // Dockerode memanggil onProgress untuk tiap baris JSON pull. Versi lama
    // memberi done() di sana, jadi install selalu "gagal pull" walau image ada.
    const r = await runInstall(fakeDocker({ progressFires: true, name: 'pg' }), OPTS);
    assert.strictEqual(r.ok, true, 'progres bukan kegagalan: ' + JSON.stringify(r));
  });

  test('settleOnce hanya membolehkan satu jawaban', async () => {
    const seen = [];
    const done = settleOnce(v => seen.push(v));
    done('a'); done('b'); done('c');
    assert.deepStrictEqual(seen, ['a']);
  });
});
