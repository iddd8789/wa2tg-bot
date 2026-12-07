'use strict';

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const baileys = require('@whiskeysockets/baileys');
const config = require('./config');
const { useBlobAuthState } = require('./authstate');
const { sessionStore } = require('./store');

const makeWASocket = baileys.default;
const {
  fetchLatestBaileysVersion,
  DisconnectReason,
  downloadMediaMessage,
  getContentType,
  BufferJSON,
  Browsers,
} = baileys;

const store = sessionStore();

const UNAUTHORIZED = [401, 403, 405];
const MAX_RECONNECTS = 3;
const silentLogger = pino({ level: 'silent' });

const handlers = {
  onMessage: null,
  onLinked: null,
  onRejected: null,
  onClosed: null,
};

let sock = null;
let linked = false;
let phoneNumber = null;
let reconnectAttempts = 0;
let pairingWait = null;
let pairNumber = null;
let freshPairing = false;
let stopped = false;
const groupNames = new Map();

function setHandlers(next) {
  Object.assign(handlers, next);
}

async function loadSession() {
  const raw = await store.load();
  if (!raw) return null;
  try {
    const blob = JSON.parse(raw, BufferJSON.reviver);
    if (!blob || !blob.creds || !blob.creds.me) return null;
    return blob;
  } catch (err) {
    return null;
  }
}

function numberFromCreds(creds) {
  try {
    const id = creds && creds.me && creds.me.id;
    return id ? String(id).split(':')[0].split('@')[0] : null;
  } catch (err) {
    return null;
  }
}

function isLinked() {
  return linked;
}

function getNumber() {
  return phoneNumber;
}

function unwrap(message) {
  let cur = message;
  for (let i = 0; i < 5 && cur; i += 1) {
    const next =
      (cur.ephemeralMessage && cur.ephemeralMessage.message) ||
      (cur.viewOnceMessage && cur.viewOnceMessage.message) ||
      (cur.viewOnceMessageV2 && cur.viewOnceMessageV2.message) ||
      (cur.viewOnceMessageV2Extension && cur.viewOnceMessageV2Extension.message) ||
      (cur.documentWithCaptionMessage && cur.documentWithCaptionMessage.message) ||
      (cur.editedMessage && cur.editedMessage.message);
    if (!next) break;
    cur = next;
  }
  return cur || {};
}

function jidDigits(jid) {
  return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function isIgnored(jid) {
  if (!config.ignoreChats.length) return false;
  const digits = jidDigits(jid);
  return config.ignoreChats.some((entry) => {
    const clean = entry.trim();
    if (!clean) return false;
    if (clean.includes('@')) return clean === jid;
    return clean.replace(/\D/g, '') === digits;
  });
}

function defaultFilename(kind, mime, given) {
  if (given) return given;
  const sub = String(mime || '').split('/')[1] || 'bin';
  const ext = sub.split(';')[0] || 'bin';
  const map = { image: 'jpg', video: 'mp4', ptv: 'mp4', voice: 'ogg', audio: 'mp3', sticker: 'webp' };
  return `${kind}-${Date.now()}.${map[kind] || ext}`;
}

async function groupName(socket, jid) {
  if (groupNames.has(jid)) return groupNames.get(jid);
  try {
    const meta = await socket.groupMetadata(jid);
    const name = (meta && meta.subject) || '';
    if (name) groupNames.set(jid, name);
    return name;
  } catch (err) {
    return '';
  }
}

async function extractContent(socket, msg) {
  const inner = unwrap(msg.message);
  const type = getContentType(inner);
  const content = inner[type] || {};

  const download = async (kind, caption) => {
    const size = Number(content.fileLength || 0);
    if (size && size > config.maxMediaMb * 1024 * 1024) {
      return {
        type: kind,
        text: `(مش اتبعت: الملف ${(size / 1024 / 1024).toFixed(1)} ميجا، أكبر من الحد ${config.maxMediaMb} ميجا)`,
      };
    }
    const buffer = await downloadMediaMessage(msg, 'buffer', {}, {
      logger: silentLogger,
      reuploadRequest: socket.updateMediaMessage,
    });
    return {
      type: kind,
      text: caption || '',
      media: {
        buffer,
        mime: content.mimetype || '',
        filename: defaultFilename(kind, content.mimetype, content.fileName),
      },
    };
  };

  switch (type) {
    case 'conversation':
      return { type: 'text', text: inner.conversation };
    case 'extendedTextMessage':
      return { type: 'text', text: content.text || '' };
    case 'imageMessage':
      return download('image', content.caption);
    case 'videoMessage':
      return download('video', content.caption);
    case 'ptvMessage':
      return download('ptv', content.caption);
    case 'audioMessage':
      return download(content.ptt ? 'voice' : 'audio', '');
    case 'documentMessage':
      return download('document', content.caption);
    case 'stickerMessage':
      return download('sticker', '');
    case 'locationMessage': {
      const lat = content.degreesLatitude;
      const lng = content.degreesLongitude;
      const head = [content.name, content.address].filter(Boolean).join('\n');
      return { type: 'location', text: `${head}\n${lat}, ${lng}\nhttps://maps.google.com/?q=${lat},${lng}`.trim() };
    }
    case 'liveLocationMessage':
      return {
        type: 'liveLocation',
        text: `${content.degreesLatitude}, ${content.degreesLongitude}\nhttps://maps.google.com/?q=${content.degreesLatitude},${content.degreesLongitude}`,
      };
    case 'contactMessage': {
      const match = String(content.vcard || '').match(/TEL[^:]*:([^\r\n]+)/i);
      return { type: 'contact', text: `${content.displayName || ''}\n${match ? match[1].trim() : ''}`.trim() };
    }
    case 'contactsArrayMessage':
      return { type: 'contact', text: (content.contacts || []).map((c) => c.displayName).join(', ') };
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
      return {
        type: 'poll',
        text: `${content.name || 'Poll'}\n${(content.options || []).map((o) => '- ' + o.optionName).join('\n')}`,
      };
    case 'buttonsResponseMessage':
      return { type: 'text', text: content.selectedDisplayText || content.selectedButtonId || '' };
    case 'listResponseMessage':
      return {
        type: 'text',
        text: (content.singleSelectReply && content.singleSelectReply.selectedRowId) || content.title || '',
      };
    case 'reactionMessage':
    case 'protocolMessage':
    case 'senderKeyDistributionMessage':
      return null;
    default:
      return { type: 'other', text: `(نوع رسالة مش مدعوم: ${type || 'unknown'})` };
  }
}

async function onIncoming(socket, msg) {
  if (!msg || !msg.message) return;
  const key = msg.key || {};
  if (key.fromMe) return;
  const remoteJid = key.remoteJid || '';
  if (!remoteJid) return;
  if (remoteJid === 'status@broadcast') return;
  if (remoteJid.endsWith('@newsletter') || remoteJid.endsWith('@broadcast')) return;
  if (isIgnored(remoteJid)) return;

  const isGroup = remoteJid.endsWith('@g.us');
  const senderJid = key.senderPn || key.participantPn || key.participant || remoteJid;
  const senderNumber = jidDigits(senderJid) || jidDigits(remoteJid);
  const name = msg.pushName || 'Unknown';
  const group = isGroup ? await groupName(socket, remoteJid) : '';

  let info;
  try {
    info = await extractContent(socket, msg);
  } catch (err) {
    info = { type: 'other', text: `(مقدرتش أقرا الرسالة: ${err.message})` };
  }
  if (!info) return;

  const raw = msg.messageTimestamp;
  const seconds = typeof raw === 'number' ? raw : raw && typeof raw.toNumber === 'function' ? raw.toNumber() : Number(raw);
  const when = new Date(seconds && !Number.isNaN(seconds) ? seconds * 1000 : Date.now());

  if (handlers.onMessage) {
    await handlers.onMessage({
      info,
      name,
      number: senderNumber,
      group,
      isGroup,
      when,
      jid: remoteJid,
      message: msg,
      socket,
    });
  }
}

function closeSocket() {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners('connection.update');
    sock.ev.removeAllListeners('messages.upsert');
  } catch (err) {
    /* ignore */
  }
  try {
    sock.end(undefined);
  } catch (err) {
    /* ignore */
  }
  sock = null;
}

async function openSocket({ pairing = false } = {}) {
  closeSocket();
  const { state, saveCreds } = await useBlobAuthState(store);
  let version;
  try {
    version = (await fetchLatestBaileysVersion()).version;
  } catch (err) {
    version = undefined;
  }

  const socket = makeWASocket({
    version,
    auth: state,
    logger: silentLogger,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock = socket;

  socket.ev.on('creds.update', saveCreds);

  socket.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        await onIncoming(socket, msg);
      } catch (err) {
        console.error('[warn] forward failed: ' + err.message);
      }
    }
  });

  socket.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && !state.creds.registered && pairing && pairingWait) {
      const waiter = pairingWait;
      pairingWait = null;
      try {
        const code = await socket.requestPairingCode(pairNumber);
        waiter.resolve(code);
      } catch (err) {
        waiter.reject(err);
      }
    }

    if (connection === 'open') {
      linked = true;
      stopped = false;
      reconnectAttempts = 0;
      phoneNumber = numberFromCreds(state.creds) || phoneNumber;
      console.log('[ok] WhatsApp linked: ' + phoneNumber);
      const fresh = pairing || freshPairing;
      freshPairing = false;
      if (handlers.onLinked) await handlers.onLinked(phoneNumber, { fresh });
    }

    if (connection === 'close') {
      linked = false;
      const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
        ? lastDisconnect.error.output.statusCode
        : undefined;

      if (pairingWait) {
        const waiter = pairingWait;
        pairingWait = null;
        waiter.reject(new Error('واتساب قفل الاتصال قبل ما يديني كود (كود ' + code + ')'));
      }

      if (UNAUTHORIZED.includes(code) || code === DisconnectReason.loggedOut) {
        stopped = true;
        console.error('[STOP] WhatsApp rejected the session (code ' + code + ')');
        if (handlers.onRejected) await handlers.onRejected(code);
        return;
      }

      if (pairing) {
        const registered = !!(state.creds && state.creds.registered);
        if (registered) {
          console.log('[i] pairing accepted, reconnecting to finish the login');
          setTimeout(() => {
            openSocket().catch((err) => console.error('[warn] reconnect failed: ' + err.message));
          }, 1500);
        } else {
          console.log('[warn] pairing connection closed (code ' + code + '), code was not used in time');
        }
        return;
      }

      if (stopped) return;

      reconnectAttempts += 1;
      if (reconnectAttempts > MAX_RECONNECTS) {
        stopped = true;
        console.error('[STOP] giving up after ' + MAX_RECONNECTS + ' reconnects (code ' + code + ')');
        if (handlers.onRejected) await handlers.onRejected(code);
        return;
      }

      const waitMs = reconnectAttempts * 10000;
      console.log('[warn] connection closed (' + code + '), retry ' + reconnectAttempts + '/' + MAX_RECONNECTS + ' in ' + waitMs / 1000 + 's');
      if (handlers.onClosed) await handlers.onClosed(code, reconnectAttempts);
      setTimeout(() => {
        openSocket().catch((err) => console.error('[warn] reconnect failed: ' + err.message));
      }, waitMs);
    }
  });
}

async function requestPairing(numberDigits) {
  stopped = false;
  freshPairing = true;
  reconnectAttempts = 0;
  closeSocket();
  await store.clear().catch(() => {});
  linked = false;
  pairNumber = numberDigits;

  const codePromise = new Promise((resolve, reject) => {
    pairingWait = { resolve, reject };
    setTimeout(() => {
      if (pairingWait) {
        pairingWait.reject(new Error('واتساب ماردش بكود في الوقت المناسب'));
        pairingWait = null;
      }
    }, 60000);
  });

  codePromise.catch(() => {});
  await openSocket({ pairing: true });
  return codePromise;
}

async function start() {
  const blob = await loadSession();
  if (!blob) {
    console.log('[i] no WhatsApp session yet, waiting for a number from Telegram');
    return;
  }
  linked = true;
  phoneNumber = numberFromCreds(blob.creds);
  console.log('[i] restoring saved WhatsApp session for ' + phoneNumber);
  await openSocket();
}

async function logout() {
  stopped = true;
  try {
    if (sock) await sock.logout();
  } catch (err) {
    /* ignore */
  }
  closeSocket();
  await store.clear().catch(() => {});
  linked = false;
  phoneNumber = null;
  console.log('[i] WhatsApp unlinked');
}

async function sendAutoReply(jid, text) {
  if (!sock || !linked) return false;
  await sock.sendMessage(jid, { text });
  return true;
}

module.exports = {
  setHandlers,
  start,
  requestPairing,
  logout,
  isLinked,
  getNumber,
  sendAutoReply,
};
