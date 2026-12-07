'use strict';

const fs = require('fs');
const config = require('./config');

const DEFAULTS = {
  linkedNumber: null,
  notifications: true,
  autoReply: { enabled: false, text: '' },
  log: [],
  lastAutoReply: {},
};

function load() {
  try {
    const raw = fs.readFileSync(config.stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...DEFAULTS, ...parsed, autoReply: { ...DEFAULTS.autoReply, ...(parsed.autoReply || {}) } };
  } catch (err) {
    return { ...DEFAULTS };
  }
}

const data = load();
let timer = null;

function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      fs.writeFileSync(config.stateFile, JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('[warn] could not save state: ' + err.message);
    }
  }, 200);
}

function addLog(entry) {
  data.log.unshift(entry);
  if (data.log.length > 100) data.log.length = 100;
  save();
}

module.exports = { data, save, addLog };
