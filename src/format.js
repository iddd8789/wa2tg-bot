'use strict';

const LABELS = {
  text: 'Text',
  image: 'Photo',
  video: 'Video',
  ptv: 'Video note',
  voice: 'Voice note',
  audio: 'Audio',
  document: 'Document',
  sticker: 'Sticker',
  location: 'Location',
  liveLocation: 'Live location',
  contact: 'Contact',
  poll: 'Poll',
  other: 'Message',
};

const ICONS = {
  text: '💬',
  image: '🖼',
  video: '🎬',
  ptv: '🎬',
  voice: '🎤',
  audio: '🎵',
  document: '📎',
  sticker: '🏷',
  location: '📍',
  liveLocation: '📍',
  contact: '👤',
  poll: '📊',
  other: '📩',
};

function escapeHtml(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function maskNumber(raw, mask = true) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return 'unknown';
  if (!mask) return '+' + digits;
  if (digits.length <= 4) return '•'.repeat(digits.length);
  const head = digits.slice(0, 4);
  const tail = digits.slice(-2);
  const hidden = Math.max(3, digits.length - head.length - tail.length);
  return '+' + head + '•'.repeat(hidden) + tail;
}

function formatTime(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone,
    }).formatToParts(date);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    return `${get('day')}/${get('month')}/${get('year')}, ${get('hour')}:${get('minute')} ${String(get('dayPeriod')).toUpperCase()}`;
  } catch (err) {
    return date.toISOString();
  }
}

function messageCard({ name, number, when, type, group, mask }) {
  const lines = [];
  if (group) lines.push(`👥 Group: ${group}`);
  lines.push(`👤 ${name || 'Unknown'}`);
  lines.push(`📱 ${maskNumber(number, mask)}`);
  lines.push(`🕒 ${when}`);
  lines.push(`${ICONS[type] || ICONS.other} ${LABELS[type] || LABELS.other}`);
  return lines.join('\n');
}

function pairingCard(code, prettyNumber) {
  const pretty = code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
  return [
    '🔗 <b>كود ربط واتساب</b>',
    '',
    `الرقم: <b>${escapeHtml(prettyNumber)}</b>`,
    '',
    `<code>${escapeHtml(pretty)}</code>`,
    '',
    '<b>خطوات الربط:</b>',
    '1️⃣ افتح واتساب على الموبايل',
    '2️⃣ الإعدادات ← الأجهزة المرتبطة',
    '3️⃣ ربط جهاز ← الربط برقم الهاتف',
    '4️⃣ اكتب الكود اللي فوق',
    '',
    '⏱️ الكود صالح لشوية دقايق بس. لو انتهى، ابعت /link تاني.',
  ].join('\n');
}

function linkedCard(prettyNumber) {
  return [
    '✅ <b>تم ربط واتساب</b>',
    '',
    `📱 الرقم: <b>${escapeHtml(prettyNumber)}</b>`,
    '',
    'من دلوقتي أي رسالة تيجي على الرقم ده هتوصلك هنا على طول، بشكل كارت فيه الاسم والرقم والوقت والنوع.',
    '',
    'عايز تفصل في أي وقت؟ /unlink',
  ].join('\n');
}

module.exports = { escapeHtml, maskNumber, formatTime, messageCard, pairingCard, linkedCard, LABELS };
