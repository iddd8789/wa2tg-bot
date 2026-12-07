'use strict';

const http = require('http');
const config = require('./config');
const tg = require('./telegram');
const wa = require('./whatsapp');
const bot = require('./bot');

function startHealthServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok ' + (wa.isLinked() ? 'whatsapp-linked' : 'whatsapp-not-linked'));
  });
  server.listen(config.port, () => console.log('[ok] health server listening on ' + config.port));
}

function startSelfPing() {
  const url = process.env.SELF_PING_URL || process.env.RENDER_EXTERNAL_URL;
  if (!url) {
    console.log('[warn] no SELF_PING_URL / RENDER_EXTERNAL_URL: relying on the external keep-alive only');
    return;
  }
  const target = url.replace(/\/$/, '') + '/';
  setInterval(() => {
    fetch(target).catch(() => {});
  }, 5 * 60 * 1000);
  console.log('[ok] self-ping every 5 minutes: ' + target);
}

async function main() {
  config.check();
  if (process.env.PORT) startHealthServer();

  try {
    const me = await tg.getMe();
    console.log('[ok] Telegram bot @' + (me.username || me.first_name) + ' is reachable');
  } catch (err) {
    console.error('\n[STOP] Telegram rejected the bot token: ' + err.message);
    console.error('Check TELEGRAM_BOT_TOKEN in .env (BotFather gives it after /newbot).\n');
    process.exit(1);
  }

  wa.setHandlers({
    onMessage: bot.forward,
    onLinked: bot.handleLinked,
    onRejected: bot.handleRejected,
    onClosed: bot.handleClosed,
  });

  await wa.start();
  bot.pollLoop().catch((err) => {
    console.error('[STOP] ' + err.message);
    process.exit(1);
  });

  await new Promise((resolve) => setTimeout(resolve, 800));
  await bot.announceStart();
}

process.on('SIGINT', () => {
  console.log('\nBye.');
  process.exit(0);
});

main().catch((err) => {
  console.error('[STOP] ' + (err.stack || err.message));
  process.exit(1);
});
