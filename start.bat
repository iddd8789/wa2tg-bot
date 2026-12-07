@echo off
title WhatsApp to Telegram bot
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js is not installed.
  echo Install it from https://nodejs.org (the LTS button), then run this file again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing what the bot needs. This takes a minute...
  call npm install --no-audit --no-fund
)

if not exist .env (
  copy .env.example .env >nul
  echo.
  echo Notepad will open now. Paste your bot token after TELEGRAM_BOT_TOKEN= and save.
  echo.
  notepad .env
)

call npm start
echo.
echo The bot stopped.
pause
