'use strict';
/* ============================================================
 * APP INSTALL — pull image, create container, start it.
 *
 * Diekstrak dari server.js supaya jalur gagalnya bisa diuji. Nilai tambah
 * utamanya bukan cosmetics: versi dalam server.js memakai
 * `followProgress(stream, onFinished, () => {})` — callback error-nya KOSONG.
 * Pull yang gagAL DI TENGAH JALUR (jaringan putus, registry error, disk penuh)
 * tidak pernah menjawab request: frontend menggantung sampai timeout-nya
 * sendiri, tanpa pesan apa pun, dan tidak ada yang dicatat.
 *
 * Aturan di modul ini:
 *  1) Settle SEKALI. Pull bisa melaporkan error setelah onFinished terpanggil (atau
 *     sebaliknya); jawaban ganda ke response = "Cannot set headers".
 *  2) Kegagalan dilaporkan, tidak ditelan: { ok:false, phase, error }.
 *  3) Kalau container sudah tercipta lalu `start()` gagal, container itu
 *     DIHAPUS. Kalau tidak, percobaan instal ulang berikutnya gagal dengan
 *     "name already in use" dan operator terjebak tanpa petunjuk.
 * ============================================================ */

// Taruh installImage/runInstall di file ini; diekspor untuk test.
function settleOnce(fn) {
  let done = false;
  return (v) => { if (done) return; done = true; fn(v); };
}

// Jalankan pull + create + start. `docker` di-inject agar test tidak pernah
// menyentuh Docker sungguhan.
function runInstall(docker, opts) {
  const { imageName, containerName, env, binds, hostConfig } = opts;
  return new Promise((resolve) => {
    const done = settleOnce(resolve);
    let createdId = null;

    const cleanup = async () => {
      if (!createdId) return;
      try { await docker.getContainer(createdId).remove({ force: true }); } catch { /* sudah hilang */ }
    };

    try {
      docker.pull(imageName, (err, stream) => {
        if (err) return done({ ok: false, phase: 'pull', error: err.message });
        if (!stream) return done({ ok: false, phase: 'pull', error: 'Docker tidak memberikan stream pull' });

        docker.modem.followProgress(stream, async () => {
          try {
            const binds_ = binds && binds.length ? binds : undefined;
            const c = await docker.createContainer({
              Image: imageName,
              name: containerName,
              Env: env,
              HostConfig: { ...(hostConfig || {}), ...(binds_ ? { Binds: binds_ } : {}), RestartPolicy: { Name: 'unless-stopped' } }
            });
            createdId = (c && c.id) || null;
            await c.start();
            done({ ok: true, containerId: createdId, name: containerName });
          } catch (e) {
            // 3) jangan tinggalkan container yatim/berhenti yang memblokir
            //    nama pada percobaan berikutnya.
            await cleanup();
            done({ ok: false, phase: createdId ? 'start' : 'create', error: e.message });
          }
        },
        // 1) + 2) error callback yang dulu kosong: sekarang kegagalan pull
        //         di tengah jalur sampai ke pemanggil.
        (perr) => done({ ok: false, phase: 'pull', error: (perr && perr.message) || 'Pull image gagal' }));
      });
    } catch (e) {
      done({ ok: false, phase: 'pull', error: e.message });
    }
  });
}

module.exports = { runInstall, settleOnce };
