'use strict';

const baileys = require('@whiskeysockets/baileys');

const { initAuthCreds, BufferJSON, proto } = baileys;

/**
 * Baileys auth state kept as one blob, so it can live in an external store
 * (Redis on hosting, a file on the laptop) instead of the container's disk.
 */
async function useBlobAuthState(store) {
  const raw = await store.load();
  let blob = null;
  try {
    blob = raw ? JSON.parse(raw, BufferJSON.reviver) : null;
  } catch (err) {
    console.error('[warn] could not parse saved session, starting a fresh one');
    blob = null;
  }

  const creds = (blob && blob.creds) || initAuthCreds();
  const keys = (blob && blob.keys) || {};
  let timer = null;

  const flush = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      await store.save(JSON.stringify({ creds, keys }, BufferJSON.replacer));
    } catch (err) {
      console.error('[warn] session save failed: ' + err.message);
    }
  };

  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flush().catch(() => {});
    }, 1500);
  };

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out = {};
        for (const id of ids) {
          let value = keys[type + '-' + id];
          if (type === 'app-state-sync-key' && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value);
          }
          out[id] = value;
        }
        return out;
      },
      set: async (data) => {
        for (const type of Object.keys(data)) {
          for (const id of Object.keys(data[type])) {
            const value = data[type][id];
            const key = type + '-' + id;
            if (value) keys[key] = value;
            else delete keys[key];
          }
        }
        schedule();
      },
    },
  };

  return { state, saveCreds: flush, clear: () => store.clear() };
}

module.exports = { useBlobAuthState };
