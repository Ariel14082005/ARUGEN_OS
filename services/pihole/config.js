'use strict';

const path = require('path');

const HOST_PATH = process.env.PIHOLE_APP_DATA || '/mnt/harddisk/app_data/pihole';
const ETC_PIHOLE = path.join(HOST_PATH, 'etc-pihole');

const PIHOLE_URL = process.env.PIHOLE_URL || 'http://127.0.0.1:8088';
const PIHOLE_PASSWORD = process.env.PIHOLE_PASSWORD || 'admin';

const ADLIST_URL = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts';
const ADLIST_FILE = path.join(ETC_PIHOLE, 'adlists', 'stevenblack.hosts');
const ADLIST_LIST = path.join(ETC_PIHOLE, 'adlists.list');
const GRAVITY_DB = path.join(ETC_PIHOLE, 'gravity.db');

module.exports = {
  HOST_PATH,
  ETC_PIHOLE,
  PIHOLE_URL,
  PIHOLE_PASSWORD,
  ADLIST_URL,
  ADLIST_FILE,
  ADLIST_LIST,
  GRAVITY_DB
};