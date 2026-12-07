'use strict';

require('dotenv').config({ quiet: true });
const path = require('path');

function bool(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  return /^(1|true|yes|y|on)$/i.test(String(value).trim());
}

const root = path.join(__dirname, '..');

const config = {
  telegramToken: String(process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramChatId: String(process.env.TELEGRAM_CHAT_ID || '').trim(),
  ownerContact: String(process.env.OWNER_CONTACT || '').trim(),
  countryCode: String(process.env.DEFAULT_COUNTRY_CODE || '20').replace(/\D/g, ''),
  maskNumber: bool(process.env.MASK_NUMBER, true),
  ignoreChats: String(process.env.IGNORE_CHATS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  timeZone: String(process.env.TIMEZONE || 'Africa/Cairo').trim(),
  maxMediaMb: Number(process.env.MAX_MEDIA_MB || 45),
  port: Number(process.env.PORT || 3000),
  sessionStore: String(process.env.SESSION_STORE || 'file').trim().toLowerCase(),
  redisUrl: String(process.env.REDIS_URL || '').trim(),
  sessionFile: String(process.env.SESSION_FILE || '').trim() || path.join(root, 'session.json'),
  authDir: path.join(root, 'auth'),
  stateFile: path.join(root, 'state.json'),
};

function check() {
  const problems = [];
  if (!config.telegramToken) problems.push('TELEGRAM_BOT_TOKEN is empty. Paste the token from BotFather into .env');
  if (!config.telegramChatId) problems.push('TELEGRAM_CHAT_ID is empty. Message @userinfobot to get your numeric id.');
  if (!/^\d+$/.test(config.telegramChatId)) problems.push('TELEGRAM_CHAT_ID must be numbers only.');
  if (problems.length) {
    console.error('\n[STOP] Fix .env first:\n' + problems.map((p) => '  - ' + p).join('\n') + '\n');
    process.exit(1);
  }
}

module.exports = config;
module.exports.check = check;
