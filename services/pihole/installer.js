'use strict';

const fs = require('fs');
const C = require('./config');
const U = require('./util');

// Image TERPIN (bukan :latest) — satu sumber di config.js.
const IMAGE = C.IMAGE;
const CONTAINER = C.CONTAINER;
const WEB_PORT = C.WEB_PORT;
const DNS_TCP = C.DNS_PORT_TCP;
const DNS_UDP = C.DNS_PORT_UDP;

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
    return { exists: false, error: err.message, dockerDown: true };
  }
}

// Deteksi konflik port 53 (TCP & UDP) SEBELUM create container.
// Beda proses owner: systemd-resolved / dnsmasq / adguard / pihole / docker-proxy / lain.
// Jika ada owner ASING (non-pihole) di port 53 → PORT_CONFLICT.
async function portConflict(docker) {
  const res = await U.portProbe53();
  // Tak bisa probe (ss hilang/gagal) bukan berarti port bebas: create container
  // di port 53 akan gagal atau bertabrakan. Perlakukan sebagai konflik.
  if (res.error) return { conflict: true, benign: false, uncertain: true, error: res.error, owners: [] };
  const own = [];
  if (res.tcp?.bound) own.push(...res.tcp.owners);
  if (res.udp?.bound) own.push(...res.udp.owners);
  // beda: semua owner yang bukan docker-proxy pihole disebut asing
  const foreign = own.filter(o => !/docker-proxy|pihole/i.test(o.proc));
  const onlyDockerPihole = own.length > 0 && foreign.length === 0;
  return {
    conflict: foreign.length > 0,
    owners: foreign,
    tcp: res.tcp, udp: res.udp,
    onlyDockerPihole
  };
}

async function createContainer(docker) {
  const hostPath = C.HOST_PATH;
  const webPassword = C.PIHOLE_PASSWORD || C.resolvePassword();
  const c = await docker.createContainer({
    Image: IMAGE,
    name: CONTAINER,
    Env: [
      'TZ=' + (process.env.TZ || 'Etc/UTC'),
      // Pi-hole v6 membaca password dari FTLCONF_webserver_api_password.
      // WEBPASSWORD (v5) hanya dihormati saat bootstrap pertama; bila volume
      // etc-pihole sudah berisi pihole.toml, nilai itu diabaikan sepenuhnya.
      'FTLCONF_webserver_api_password=' + webPassword,
      'WEBPASSWORD=' + webPassword
    ],
    HostConfig: {
      PortBindings: {
        // Pi-hole melayani web di port 80 di dalam container; WEB_PORT hanya
        // port di sisi host. Memakai [WEB_PORT + '/tcp'] menghasilkan binding
        // 8088->8088 yang tidak pernah dilisten FTL (health "fetch failed").
        ['80/tcp']: [{ HostPort: WEB_PORT }],
        [DNS_TCP + '/tcp']: [{ HostPort: DNS_TCP }],
        [DNS_UDP + '/udp']: [{ HostPort: DNS_UDP }]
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
async function ensure(docker, opts = {}) {
  const steps = [];
  let info = await containerInfo(docker);

  // Pre-flight: konflik port 53 (hanya relevan saat akan membuat container baru)
  if (!info.exists) {
    const pc = await portConflict(docker);
    if (pc.conflict) {
      const who = pc.owners.map(o => `${o.proc} (pid ${o.pid})`).join(', ');
      return { info: { exists: false, portConflict: true, owners: pc.owners }, state: 'PORT_CONFLICT', step: 'port53', detail: `Port 53 dipakai: ${who}` };
    }
    fs.mkdirSync(C.HOST_PATH + '/etc-pihole', { recursive: true });
    fs.mkdirSync(C.HOST_PATH + '/etc-dnsmasq.d', { recursive: true });
    steps.push('mkdir_data');
    // Adlist lokal wajib valid; error DITAMPILKAN (tidak di-swallow)
    const ad = await U.ensureLocalAdlistFile();
    steps.push('adlist_file:' + (ad.domains || 0));
    await createContainer(docker);
    info = await containerInfo(docker);
    steps.push('create_container');
  } else if (info.state !== 'running') {
    try {
      await docker.getContainer(info.id).start();
    } catch (err) {
      // Bila start gagal karena bind port 53 di-ambil owner asing → laporkan
      const pc = await portConflict(docker);
      if (pc.conflict) {
        return { info, state: 'PORT_CONFLICT', step: 'start', detail: `Port 53 dipakai: ${pc.owners.map(o => o.proc).join(', ')}` };
      }
      return { info, state: 'ERROR', step: 'start', detail: 'Gagal start container: ' + err.message };
    }
    info = await containerInfo(docker);
    steps.push('start_container');
  }

  if (info.state !== 'running') {
    return { info, state: 'ERROR', step: 'start', detail: 'Container Pi-hole tidak bisa jalan (' + info.state + ')' };
  }

  // Container jalan — bereskan konfigurasi (error penting tidak di-swallow)
  let ns;
  try {
    ns = await U.ensureContainerDns(docker);
    steps.push('resolv_conf=' + ns);
    if (opts.upstream) {
      try {
        await U.ensureUpstream(docker, ns);
        steps.push('upstream=' + ns);
      } catch (err) {
        return { info, state: 'DEGRADED', step: 'upstream', detail: 'Gagal set upstream DNS: ' + err.message };
      }
    }
  } catch (err) {
    return { info, state: 'DEGRADED', step: 'resolv', detail: 'Gagal set resolv.conf container: ' + err.message };
  }

  let pwChanged;
  try {
    pwChanged = await U.ensurePassword(docker);
    if (pwChanged) steps.push('password_synced');
  } catch (err) {
    return { info, state: 'DEGRADED', step: 'password', detail: 'Gagal sinkron password: ' + err.message };
  }

  // Gravity: pastikan adlist ter-seed & gravity ter-build bila kosong
  let gravEmpty;
  try {
    gravEmpty = await gravityEmpty(docker);
  } catch (err) {
    return { info, state: 'DEGRADED', step: 'gravity_check', detail: 'Gagal cek gravity: ' + err.message };
  }
  if (gravEmpty) {
    await U.ensureLocalAdlistFile();
    await U.seedAdlistDb(docker);
    steps.push('seed_adlist');
    try {
      await U.ensureGravity(docker);
      steps.push('gravity_build');
    } catch (err) {
      return { info, state: 'GRAVITY_EMPTY', step: 'gravity_build', detail: 'Gravity kosong & gagal di-build: ' + err.message };
    }
  }

  return { info, steps, state: 'RUNNING' };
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
  // Kegagalan start tidak boleh ditelan: tanpa container hidup, ensureGravity
  // akan gagal dengan pesan yang menyesatkan (FTL tidak merespons), bukan
  // "container tidak mau start".
  if (info.state !== 'running') await docker.getContainer(info.id).start();
  await U.ensureGravity(docker);
}

module.exports = { IMAGE, CONTAINER, WEB_PORT, DNS_TCP, DNS_UDP, containerInfo, ensure, install, runGravity, portConflict, gravityEmpty };