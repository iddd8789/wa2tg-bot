'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');

const SESSION_KEY = 'wa2tg:auth';

function fileStore(filePath) {
  return {
    kind: 'file',
    async acquireLock() { return true; },
    async refreshLock() { return true; },
    async releaseLock() {},
    async load() {
      try {
        return fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        return null;
      }
    },
    async save(raw) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, raw);
    },
    async clear() {
      try {
        fs.rmSync(filePath);
      } catch (err) {
        /* ignore */
      }
    },
  };
}

function redisStore(url) {
  const Redis = require('ioredis');
  const client = new Redis(url, { maxRetriesPerRequest: 3 });
  client.on('error', (err) => console.error('[warn] redis: ' + err.message));
  return {
    kind: 'redis',
    async load() {
      return client.get(SESSION_KEY);
    },
    async acquireLock(key, ttlMs, token) {
      const res = await client.set(key, token, 'PX', ttlMs, 'NX');
      return res === 'OK';
    },
    async refreshLock(key, ttlMs, token) {
      const current = await client.get(key);
      if (current !== token) return false;
      await client.pexpire(key, ttlMs);
      return true;
    },
    async releaseLock(key, token) {
      const current = await client.get(key);
      if (current === token) await client.del(key);
    },
    async save(raw) {
      await client.set(SESSION_KEY, raw);
    },
    async clear() {
      await client.del(SESSION_KEY);
    },
  };
}

let cached = null;

function sessionStore() {
  if (cached) return cached;
  cached = buildStore();
  return cached;
}

function buildStore() {
  if (config.sessionStore === 'redis') {
    if (!config.redisUrl) {
      console.error('[STOP] SESSION_STORE=redis but REDIS_URL is empty.');
      process.exit(1);
    }
    console.log('[i] session store: redis');
    return redisStore(config.redisUrl);
  }
  console.log('[i] session store: file ' + config.sessionFile);
  return fileStore(config.sessionFile);
}

module.exports = { sessionStore };
