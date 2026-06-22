# Cloudflare deploy

## Что нужно от тебя

1. Аккаунт Cloudflare.
2. Установленный Wrangler:

```bash
npm install
```

3. Логин в Cloudflare:

```bash
npx wrangler login
```

4. Создать D1 базу:

```bash
npx wrangler d1 create director-kanban-db
```

Команда вернет `database_id`. Вставь его в `wrangler.toml` вместо:

```toml
database_id = "PASTE_D1_DATABASE_ID_HERE"
```

5. Применить миграцию:

```bash
npm run cf:d1:migrate:remote
```

6. Создать Pages-проект и задеплоить:

```bash
npm run cf:deploy
```

После деплоя Cloudflare даст URL вида:

```text
https://director-kanban.pages.dev
```

7. В Cloudflare Pages добавь переменные/секреты:

```text
APP_PASSWORD=пароль_для_входа
APP_SECRET=длинная_случайная_строка
BOT_TOKEN=токен_бота
PUBLIC_URL=https://director-kanban.pages.dev
```

`BOT_TOKEN` лучше хранить как secret, не в коде.

8. Привязать Mini App к боту:

Локально в `.env` поставь:

```env
BOT_TOKEN=токен_бота
PUBLIC_URL=https://director-kanban.pages.dev
```

И запусти:

```bash
npm run bot:setup
```

## Что будет работать

- Cloudflare Pages отдает интерфейс Mini App.
- Pages Functions обрабатывают API.
- D1 хранит доски и стикеры.
- Компьютер можно выключать, приложение продолжит работать.

