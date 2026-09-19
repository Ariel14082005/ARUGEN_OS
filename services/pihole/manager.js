'use strict';

const C = require('./config');
const { containerInfo } = require('./installer');

async function start(docker) {
  const info = await containerInfo(docker);
  if (!info.exists) throw new Error('Pi-hole belum terinstal');
  if (info.state !== 'running') {
    await docker.getContainer(info.id).start();
    return { action: 'started' };
  }
  return { action: 'already_running' };
}

// stop + start ulang tanpa `docker restart` (FTL/s6 tidak exit clean pada kill event)
async function restart(docker) {
  const info = await containerInfo(docker);
  if (!info.exists) throw new Error('Pi-hole belum terinstal');
  if (info.state === 'running') {
    await docker.getContainer(info.id).stop({ t: 5 }).catch(() => {});
  }
  await docker.getContainer(info.id).start();
  return { action: 'restarted' };
}

async function stop(docker) {
  const info = await containerInfo(docker);
  if (!info.exists) throw new Error('Pi-hole belum terinstal');
  if (info.state === 'running') {
    await docker.getContainer(info.id).stop({ t: 5 }).catch(() => {});
  }
  return { action: 'stopped' };
}

module.exports = { start, restart, stop };