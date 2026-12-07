'use strict';

const config = require('./config');
const state = require('./state');
const tg = require('./telegram');
const wa = require('./whatsapp');
const { escapeHtml, maskNumber, formatTime, messageCard, pairingCard, linkedCard } = require('./format');

const CHAT = config.telegramChatId;
const pending = new Map();
const AUTO_REPLY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

let lastRejectNotice = 0;

function isAllowed(chatId) {
  return String(chatId) === String(CHAT);
}

function mainKeyboard() {
  const rows = [];
  if (!wa.isLinked()) rows.push([{ text: '🔗 ربط واتساب', callback_data: 'link' }]);
  rows.push([{ text: '🔔 الإشعارات', callback_data: 'notif' }, { text: '💬 الرد التلقائي', callback_data: 'auto' }]);
  rows.push([{ text: '🔌 فصل واتساب', callback_data: 'unlink' }, { text: '🧹 مسح السجل', callback_data: 'clearlog' }]);
  rows.push([{ text: '📞 كلم المالك', callback_data: 'owner' }, { text: '📜 الأوامر', callback_data: 'cmds' }]);
  return rows;
}

function statusLine() {
  if (wa.isLinked()) return '✅ مربوط: <b>' + escapeHtml('+' + (wa.getNumber() || '')) + '</b>';
  return '❌ مش مربوط';
}

function menuText() {
  return [
    '👋 <b>بوت واتساب ← تليجرام</b>',
    '',
    'الحالة: ' + statusLine(),
    'الإشعارات: ' + (state.data.notifications ? 'شغالة ✅' : 'مقفولة 🔕'),
    'الرد التلقائي: ' + (state.data.autoReply.enabled ? 'شغال ✅' : 'مقفول 🔕'),
    '',
    'اختار من الزراير:',
  ].join('\n');
}

async function sendMenu(chatId, messageId) {
  const text = menuText();
  const keyboard = mainKeyboard();
  if (messageId) {
    try {
      await tg.editMessage(chatId, messageId, text, keyboard);
      return;
    } catch (err) {
      /* fall through to a new message */
    }
  }
  await tg.sendMessage(chatId, text, keyboard);
}

function normalizeNumber(input) {
  let digits = String(input || '').replace(/\D/g, '');
  const cc = config.countryCode || '20';
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = cc + digits.slice(1);
  else if (!digits.startsWith(cc) && digits.length <= 10) digits = cc + digits;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

async function startPairing(chatId, rawNumber) {
  const number = normalizeNumber(rawNumber);
  if (!number) {
    await tg.sendMessage(chatId, '❌ الرقم مش واضح. ابعته بكود البلد، مثلاً <code>201553396362</code> أو <code>01553396362</code>.');
    return;
  }
  pending.delete(chatId);
  await tg.sendMessage(chatId, '⏳ بجهز كود الربط للرقم <b>+' + escapeHtml(number) + '</b>...');
  try {
    const code = await wa.requestPairing(number);
    await tg.sendMessage(chatId, pairingCard(code, '+' + number));
  } catch (err) {
    console.error('[warn] pairing failed: ' + err.message);
    await tg.sendMessage(chatId, '❌ مقدرتش أجيب كود الربط: ' + escapeHtml(err.message) + '\n\nجرب تاني: /link');
  }
}

async function showLog(chatId) {
  const entries = state.data.log.slice(0, 15);
  if (!entries.length) {
    await tg.sendMessage(chatId, 'السجل فاضي.');
    return;
  }
  const lines = entries.map((entry) => '• ' + entry.when + ' — ' + escapeHtml(entry.from) + ' — ' + escapeHtml(entry.type) + ' — ' + escapeHtml(entry.preview));
  await tg.sendMessage(chatId, '<b>آخر الرسايل:</b>\n\n' + lines.join('\n'));
}

const COMMANDS = [
  '/start — القائمة',
  '/link — ربط واتساب برقم',
  '/unlink — فصل واتساب',
  '/status — الحالة',
  '/log — آخر الرسايل',
  '/help — الأوامر',
].join('\n');

async function handleText(chatId, text) {
  const trimmed = String(text || '').trim();
  const lower = trimmed.toLowerCase();
  const waiting = pending.get(chatId);

  if (waiting === 'number') {
    await startPairing(chatId, trimmed);
    return;
  }

  if (waiting === 'autoreply') {
    pending.delete(chatId);
    const value = trimmed.slice(0, 500);
    state.data.autoReply.text = value;
    state.data.autoReply.enabled = true;
    state.save();
    await tg.sendMessage(chatId, '✅ اتحفظ الرد التلقائي وشغلته:\n\n<i>' + escapeHtml(value) + '</i>');
    await sendMenu(chatId);
    return;
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (!wa.isLinked() && digitsOnly.length >= 8 && /^[+\d][\d\s\-()]+$/.test(trimmed)) {
    await startPairing(chatId, trimmed);
    return;
  }

  if (lower === '/start' || lower === '/menu' || trimmed === 'القائمة') {
    await sendMenu(chatId);
    return;
  }

  if (lower === '/link') {
    if (wa.isLinked()) {
      await tg.sendMessage(chatId, 'واتساب مربوط بالفعل. لو عايز تربط رقم تاني، افصل الأول: /unlink');
      return;
    }
    pending.set(chatId, 'number');
    await tg.sendMessage(chatId, 'ابعت رقم الواتساب اللي عايز تربطه.\nمثال: <code>201553396362</code>');
    return;
  }

  if (lower === '/unlink') {
    await tg.sendMessage(chatId, 'متأكد إنك عايز تفصل واتساب؟', [[{ text: '✅ أيوه افصل', callback_data: 'unlink_yes' }, { text: '↩️ لأ', callback_data: 'back' }]]);
    return;
  }

  if (lower === '/status') {
    await tg.sendMessage(chatId, [
      '<b>الحالة</b>',
      '',
      'واتساب: ' + statusLine(),
      'الإشعارات: ' + (state.data.notifications ? 'شغالة ✅' : 'مقفولة 🔕'),
      'الرد التلقائي: ' + (state.data.autoReply.enabled ? 'شغال ✅' : 'مقفول 🔕'),
      'الوقت: ' + formatTime(new Date(), config.timeZone),
    ].join('\n'));
    return;
  }

  if (lower === '/log') {
    await showLog(chatId);
    return;
  }

  if (lower === '/help' || lower === '/commands') {
    await tg.sendMessage(chatId, '<b>الأوامر</b>\n\n' + COMMANDS);
    return;
  }

  if (lower === '/id') {
    await tg.sendMessage(chatId, 'chat id: <code>' + escapeHtml(chatId) + '</code>');
    return;
  }

  if (!wa.isLinked()) {
    pending.set(chatId, 'number');
    await tg.sendMessage(chatId, 'ابعت رقم الواتساب اللي عايز تربطه عشان نبدأ.\nمثال: <code>201553396362</code>');
    return;
  }

  await sendMenu(chatId);
}

async function handleCallback(callback) {
  const chatId = callback.message && callback.message.chat && callback.message.chat.id;
  const messageId = callback.message && callback.message.message_id;
  const data = callback.data || '';
  if (!isAllowed(chatId)) {
    await tg.answerCallback(callback.id);
    return;
  }

  if (data === 'back') {
    await tg.answerCallback(callback.id);
    await sendMenu(chatId, messageId);
    return;
  }

  if (data === 'link') {
    await tg.answerCallback(callback.id);
    if (wa.isLinked()) {
      await tg.sendMessage(chatId, 'واتساب مربوط بالفعل.');
      return;
    }
    pending.set(chatId, 'number');
    await tg.sendMessage(chatId, 'ابعت رقم الواتساب اللي عايز تربطه.\nمثال: <code>201553396362</code>');
    return;
  }

  if (data === 'notif') {
    state.data.notifications = !state.data.notifications;
    state.save();
    await tg.answerCallback(callback.id, state.data.notifications ? 'الإشعارات شغالة' : 'الإشعارات مقفولة');
    await sendMenu(chatId, messageId);
    return;
  }

  if (data === 'auto') {
    await tg.answerCallback(callback.id);
    const on = state.data.autoReply.enabled;
    const text = state.data.autoReply.text;
    const body = [
      '💬 <b>الرد التلقائي</b>',
      '',
      'الحالة: ' + (on ? 'شغال ✅' : 'مقفول 🔕'),
      text ? 'الرد: <i>' + escapeHtml(text) + '</i>' : 'مفيش رد متحدد.',
      '',
      '⚠️ لو شغلته، البوت هيرد على أي حد يبعتلك رسالة خاصة على واتساب، مرة كل ٦ ساعات لكل شخص. ده بيرد باسمك، فخلي بالك.',
    ].join('\n');
    await tg.sendMessage(chatId, body, [
      [{ text: on ? '🔕 اقفله' : '✅ شغله', callback_data: on ? 'auto_off' : 'auto_on' }],
      [{ text: '✏️ غيّر نص الرد', callback_data: 'auto_text' }],
      [{ text: '↩️ رجوع', callback_data: 'back' }],
    ]);
    return;
  }

  if (data === 'auto_on') {
    if (!state.data.autoReply.text) {
      await tg.answerCallback(callback.id);
      pending.set(chatId, 'autoreply');
      await tg.sendMessage(chatId, 'ابعت نص الرد اللي عايز البوت يبعته لأي حد يبعتلك.');
      return;
    }
    state.data.autoReply.enabled = true;
    state.save();
    await tg.answerCallback(callback.id, 'الرد التلقائي شغال');
    await sendMenu(chatId);
    return;
  }

  if (data === 'auto_off') {
    state.data.autoReply.enabled = false;
    state.save();
    await tg.answerCallback(callback.id, 'الرد التلقائي مقفول');
    await sendMenu(chatId);
    return;
  }

  if (data === 'auto_text') {
    await tg.answerCallback(callback.id);
    pending.set(chatId, 'autoreply');
    await tg.sendMessage(chatId, 'ابعت نص الرد الجديد.');
    return;
  }

  if (data === 'unlink') {
    await tg.answerCallback(callback.id);
    await tg.sendMessage(chatId, 'متأكد إنك عايز تفصل واتساب؟', [[{ text: '✅ أيوه افصل', callback_data: 'unlink_yes' }, { text: '↩️ لأ', callback_data: 'back' }]]);
    return;
  }

  if (data === 'unlink_yes') {
    await tg.answerCallback(callback.id, 'بفصل...');
    try {
      await wa.logout();
    } catch (err) {
      console.error('[warn] unlink failed: ' + err.message);
    }
    await tg.sendMessage(chatId, '🔌 اتشال الربط. لو عايز تربط تاني: /link');
    await sendMenu(chatId);
    return;
  }

  if (data === 'clearlog') {
    state.data.log = [];
    state.save();
    await tg.answerCallback(callback.id, 'تم مسح السجل');
    await sendMenu(chatId, messageId);
    return;
  }

  if (data === 'owner') {
    await tg.answerCallback(callback.id);
    await tg.sendMessage(chatId, config.ownerContact
      ? '📞 <b>المالك</b>\n\n' + escapeHtml(config.ownerContact)
      : '📞 المالك مش متحدد. حط <code>OWNER_CONTACT</code> في ملف .env');
    return;
  }

  if (data === 'cmds') {
    await tg.answerCallback(callback.id);
    await tg.sendMessage(chatId, '<b>الأوامر</b>\n\n' + COMMANDS);
    return;
  }

  await tg.answerCallback(callback.id);
}

async function forward({ info, name, number, group, when, jid }) {
  const card = messageCard({
    name,
    number,
    when: formatTime(when, config.timeZone),
    type: info.type,
    group,
    mask: config.maskNumber,
  });

  state.addLog({
    when: formatTime(when, config.timeZone),
    from: config.maskNumber ? maskNumber(number) : '+' + number,
    type: info.type,
    preview: String(info.text || '').slice(0, 60) || '-',
  });

  if (state.data.autoReply.enabled && state.data.autoReply.text && jid && !jid.endsWith('@g.us')) {
    const last = state.data.lastAutoReply[jid] || 0;
    if (Date.now() - last > AUTO_REPLY_COOLDOWN_MS) {
      try {
        await wa.sendAutoReply(jid, state.data.autoReply.text);
        state.data.lastAutoReply[jid] = Date.now();
        state.save();
      } catch (err) {
        console.error('[warn] auto reply failed: ' + err.message);
      }
    }
  }

  if (!state.data.notifications) return;

  const content = String(info.text || '').trim();
  if (!info.media) {
    await tg.sendMessage(CHAT, content ? card + '\n\n' + escapeHtml(content) : card);
    return;
  }

  const combined = content ? card + '\n\n' + content : card;
  const caption = combined.length <= 1024 ? combined : card;
  let kind = info.media.kind || info.type;
  if (kind === 'ptv') kind = 'video';
  if (kind === 'image' && info.media.buffer.length > 9 * 1024 * 1024) kind = 'document';

  try {
    await tg.sendMedia(kind, info.media.buffer, { caption, mime: info.media.mime, filename: info.media.filename });
  } catch (err) {
    console.error('[warn] sendMedia failed (' + err.message + '), retrying as document');
    await tg.sendMedia('document', info.media.buffer, { caption, mime: info.media.mime, filename: info.media.filename });
  }

  if (caption !== combined && content) {
    await tg.sendMessage(CHAT, escapeHtml(content));
  }
}

async function handleLinked(number, options) {
  if (!options || !options.fresh) return;
  try {
    await tg.sendMessage(CHAT, linkedCard('+' + (number || '')));
    await sendMenu(CHAT);
  } catch (err) {
    console.error('[warn] could not send linked message: ' + err.message);
  }
}

async function handleRejected(code) {
  if (Date.now() - lastRejectNotice < 30000) return;
  lastRejectNotice = Date.now();
  try {
    await wa.logout();
  } catch (err) {
    /* ignore */
  }
  try {
    await tg.sendMessage(CHAT, [
      '❌ <b>واتساب رفض الجلسة</b>',
      '',
      'واتساب وقف الاتصال (كود ' + escapeHtml(String(code || '?')) + '). غالباً الرقم اتحظر، أو الجهاز اتشال من الأجهزة المرتبطة.',
      '',
      'البوت مش هيحاول تاني لوحده، عشان ميعرضش رقمك لخطر أكبر.',
      'عايز تجرب من جديد؟ /link',
    ].join('\n'));
  } catch (err) {
    console.error('[warn] could not send rejection notice: ' + err.message);
  }
}

async function handleClosed(code, attempt) {
  if (attempt > 1) return;
  try {
    await tg.sendMessage(CHAT, '⚠️ الاتصال بواتساب اتقطع (كود ' + escapeHtml(String(code || '?')) + '). بحاول أوصل تاني...');
  } catch (err) {
    /* ignore */
  }
}

let offset = 0;
let polling = false;

async function pollLoop() {
  polling = true;
  try {
    const last = await tg.getUpdates(-1, 0);
    if (Array.isArray(last) && last.length) offset = last[last.length - 1].update_id + 1;
  } catch (err) {
    console.error('[warn] getUpdates warmup failed: ' + err.message);
  }

  while (polling) {
    try {
      const updates = await tg.getUpdates(offset, 25);
      for (const update of updates || []) {
        offset = update.update_id + 1;
        try {
          if (update.callback_query) {
            await handleCallback(update.callback_query);
          } else if (update.message) {
            const chatId = update.message.chat && update.message.chat.id;
            if (!isAllowed(chatId)) {
              await tg.sendMessage(chatId, 'البوت ده خاص.').catch(() => {});
              continue;
            }
            await handleText(chatId, update.message.text || '');
          }
        } catch (err) {
          console.error('[warn] update failed: ' + err.message);
        }
      }
    } catch (err) {
      if (err.status === 401 || err.status === 404) {
        console.error('[STOP] Telegram rejected the bot token: ' + err.message);
        process.exit(1);
      }
      console.error('[warn] polling error: ' + err.message);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function announceStart() {
  try {
    await tg.sendMessage(CHAT, wa.isLinked()
      ? '✅ البوت شغال. واتساب مربوط: <b>' + escapeHtml('+' + (wa.getNumber() || '')) + '</b>'
      : '✅ البوت شغال. واتساب مش مربوط لسه.');
    await sendMenu(CHAT);
  } catch (err) {
    console.error('[warn] could not message you on Telegram yet: ' + err.message);
    console.error('       Open your bot in Telegram and press Start once.');
  }
}

module.exports = {
  pollLoop,
  announceStart,
  forward,
  handleLinked,
  handleRejected,
  handleClosed,
  normalizeNumber,
  menuText,
  mainKeyboard,
  stopPolling: () => { polling = false; },
};
