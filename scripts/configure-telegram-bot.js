import { readFileSync } from 'node:fs';

loadEnv();

const token = process.env.BOT_TOKEN;
const publicUrl = process.env.PUBLIC_URL;

if (!token) {
  console.error('BOT_TOKEN не задан. Скопируй .env.example в .env и вставь токен от BotFather.');
  process.exit(1);
}

if (!publicUrl || !publicUrl.startsWith('https://')) {
  console.error('PUBLIC_URL должен быть HTTPS-ссылкой, например адресом ngrok.');
  process.exit(1);
}

await callTelegram('setMyCommands', {
  commands: [
    { command: 'start', description: 'Открыть канбан' }
  ]
});

await callTelegram('setChatMenuButton', {
  menu_button: {
    type: 'web_app',
    text: 'Открыть канбан',
    web_app: { url: publicUrl }
  }
});

console.log('Бот настроен. В Telegram открой бота и нажми кнопку меню "Открыть канбан".');

async function callTelegram(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!data.ok) {
    console.error(data);
    process.exit(1);
  }
}

function loadEnv() {
  try {
    const raw = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index === -1) continue;
      const key = trimmed.slice(0, index).trim();
      const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, '');
      if (key && process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // .env is optional for hosted environments.
  }
}
