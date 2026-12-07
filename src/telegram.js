'use strict';

const config = require('./config');

const MAX_TEXT = 4000;

function api(method) {
  return `https://api.telegram.org/bot${config.telegramToken}/${method}`;
}

async function call(method, payload, timeoutMs = 20000) {
  const res = await fetch(api(method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    const err = new Error(`Telegram ${method}: ${data.description || res.status}`);
    err.status = res.status;
    err.description = data.description || '';
    throw err;
  }
  return data.result;
}

function split(text, limit = MAX_TEXT) {
  const out = [];
  let rest = String(text === undefined || text === null ? '' : text);
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit * 0.5) cut = limit;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  out.push(rest);
  return out;
}

async function sendMessage(chatId, text, keyboard, extra = {}) {
  const chunks = split(text);
  let last = null;
  for (let i = 0; i < chunks.length; i += 1) {
    const isLast = i === chunks.length - 1;
    const payload = {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra,
    };
    if (isLast && keyboard) payload.reply_markup = { inline_keyboard: keyboard };
    last = await call('sendMessage', payload);
  }
  return last;
}

async function editMessage(chatId, messageId, text, keyboard) {
  try {
    return await call('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text: String(text).slice(0, MAX_TEXT),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: keyboard ? { inline_keyboard: keyboard } : undefined,
    });
  } catch (err) {
    if (/message is not modified/i.test(err.description || '')) return null;
    throw err;
  }
}

async function answerCallback(callbackId, text) {
  try {
    await call('answerCallbackQuery', { callback_query_id: callbackId, text: text || undefined });
  } catch (err) {
    /* answering is best effort */
  }
}

async function getUpdates(offset, timeout = 25) {
  return call('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] }, (timeout + 15) * 1000);
}

function filePart(buffer, mime) {
  return new Blob([buffer], { type: mime || 'application/octet-stream' });
}

async function sendMedia(kind, buffer, { caption = '', mime = '', filename = 'file' } = {}) {
  const form = new FormData();
  form.append('chat_id', config.telegramChatId);
  if (caption) form.append('caption', caption.slice(0, 1024));

  const field = { photo: 'photo', voice: 'voice', audio: 'audio', video: 'video', sticker: 'sticker' }[kind] || 'document';
  const method = { photo: 'sendPhoto', voice: 'sendVoice', audio: 'sendAudio', video: 'sendVideo', sticker: 'sendSticker' }[kind] || 'sendDocument';
  form.append(field, filePart(buffer, mime), filename);

  const res = await fetch(api(method), { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}

async function getMe() {
  return call('getMe', {});
}

module.exports = { call, sendMessage, editMessage, answerCallback, getUpdates, sendMedia, getMe, split };
