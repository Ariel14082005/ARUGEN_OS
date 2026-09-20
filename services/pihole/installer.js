'use strict';

const fs = require('fs');
const C = require('./config');
const U = require('./util');

const IMAGE = 'pihole/pihole:latest';
const CONTAINER = 'pihole';

async function containerInfo(docker) {
  try {
    const cs = await docker.listContainers({ all: true });
    const found = cs.find(c => c.Names.includes('/' + CONTAINER));
    if (!found) return { exists: false };
    return {
      exists: true,
      id: found.Id,
      state: found.State,
      status: found.Status,
      image: found.Image,
      created: found.Created
    };
  } catch (err) {
    return { exists: false, error: err.message };
  }
}

async function createContainer(docker) {
  const hostPath = C.HOST_PATH;
  // resolve password: jika kosong, generate acak & persist ke .env
  const webPassword = C.PIHOLE_PASSWORD || C.resolvePassword();
  const c = await docker.createContainer({
    Image: IMAGE,
    name: CONTAINER,
    Env: [
      'TZ=' + (process.env.TZ || 'Etc/UTC'),
      'WEBPASSWORD=' + webPassword
    ],
    HostConfig: {
      PortBindings: {
        '80/tcp': [{ HostPort: '8088' }],
        '53/tcp': [{ HostPort: '53' }],
        '53/udp': [{ HostPort: '53' }]
      },
      Binds: [
        hostPath + '/etc-pihole:/etc/pihole',
        hostPath + '/etc-dnsmasq.d:/etc/dnsmasq.d'
      ],
      RestartPolicy: { Name: 'unless-stopped' }
    }
  });
  await c.start();
  return c.id;
}

// Instal/repair idempoten — tidak menyentuh host networking/firewall.
// 1) pastikan data dir + adlist lokal (download di HOST, bukan di container)
// 2) pastikan container ada & jalan
// 3) pastikan resolv.conf container -> gateway (DNS terjangkau)
// 4) pastikan upstream = gateway + password FTL benar
// 5) pastikan adlist ter-seed di gravity.db ; rebuild gravity bila kosong
async function ensure(docker, opts = {}) {
  const steps = [];
  let info = await containerInfo(docker);

  if (!info.exists) {
    fs.mkdirSync(C.HOST_PATH + '/etc-pihole', { recursive: true });
    fs.mkdirSync(C.HOST_PATH + '/etc-dnsmasq.d', { recursive: true });
    steps.push('mkdir_data');
    await U.ensureLocalAdlistFile();
    steps.push('adlist_file');
    try {
      await createContainer(docker);
      info = await containerInfo(docker);
      steps.push('create_container');
    } catch (err) {
      // mungkin sedang boot oleh autoBootstrap — coba mulai saja
      throw new Error('Gagal membuat container Pi-hole: ' + err.message);
    }
  } else if (info.state !== 'running') {
    await docker.getContainer(info.id).start().catch(() => {});
    info = await containerInfo(docker);
    steps.push('start_container');
  }

  if (info.state !== 'running') throw new Error('Container Pi-hole ada tapi tidak bisa jalan (' + info.state + ')');

  // container jalan: bereskan config
  const ns = await U.ensureContainerDns(docker).catch(() => null);
  if (ns) { steps.push('resolv_conf=' + ns); if (opts.upstream) await U.ensureUpstream(docker, ns).catch(() => {}); }
  const pwChanged = await U.ensurePassword(docker);
  if (pwChanged) steps.push('password_synced');

  // gravity: pastikan adlist ter-seed kemudian gravity ter-build (lbs ringan: hanya bila kosong)
  const gravEmpty = await gravityEmpty(docker);
  if (gravEmpty) {
    await U.ensureLocalAdlistFile();
    await U.seedAdlistDb(docker);
    steps.push('seed_adlist');
    await U.ensureGravity(docker);
    steps.push('gravity_build');
  }

  return { info, steps };
}

async function gravityEmpty(docker) {
  const out = await U.hexec(docker.getContainer(CONTAINER),
    ['sh', '-c', 'echo "SELECT COUNT(*) FROM gravity;" | pihole-FTL sqlite3 -ni /etc/pihole/gravity.db'], 15000);
  const m = out.match(/\d+/);
  return !m || parseInt(m[0], 10) === 0;
}

async function install(docker) {
  return ensure(docker, { upstream: true });
}

async function runGravity(docker) {
  const info = await containerInfo(docker);
  if (!info.exists) throw new Error('Pi-hole belum terinstal');
  if (info.state !== 'running') await docker.getContainer(info.id).start().catch(() => {});
  await U.ensureGravity(docker);
}

module.exports = { IMAGE, CONTAINER, containerInfo, ensure, install, runGravity };