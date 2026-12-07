# Hosted version (Render free tier)

Runs the same bot as the laptop version, on Render's free plan.

## Environment variables

| Key | Value |
|---|---|
| `TELEGRAM_BOT_TOKEN` | the BotFather token |
| `TELEGRAM_CHAT_ID` | his numeric Telegram id |
| `SESSION_STORE` | `redis` |
| `REDIS_URL` | the Render Key Value internal connection string |
| `OWNER_CONTACT` | optional, shown by the contact button |
| `MASK_NUMBER` | `true` |
| `TIMEZONE` | `Africa/Cairo` |

The WhatsApp session lives in the Redis instance, not on the container disk, so a
restart or a spin-down does not force a new pairing.

`PORT` is set by Render; the app serves `GET /` with `ok whatsapp-linked` or
`ok whatsapp-not-linked` for the health check and the keep-alive ping.

## Free tier limits worth knowing

- A free web service spins down after 15 minutes without inbound traffic, and a
  spin-up takes about a minute. The GitHub Actions workflow in
  `.github/workflows/keepalive.yml` pings `/` every 5 minutes to prevent that.
- Free services have an ephemeral disk, hence the Redis session store.
- A workspace gets 750 free instance hours per month. One always-on service
  uses about 730.
