'use strict';

const config = require('./config');
const tg = require('./telegram');

(async () => {
  config.check();
  const me = await tg.getMe();
  console.log('[ok] Token works. Bot: @' + (me.username || me.first_name));
  await tg.sendMessage(config.telegramChatId, '✅ اختبار: البوت شغال ومقدر يبعتلك رسايل.');
  console.log('[ok] Test message sent to Telegram.');
})().catch((err) => {
  console.error('[error] ' + err.message);
  if (/chat not found/i.test(err.message)) {
    console.error('Open your bot in Telegram and press Start once, then run it again.');
  }
  process.exit(1);
});
