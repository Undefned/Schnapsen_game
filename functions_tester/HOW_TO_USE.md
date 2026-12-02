# Schnapsen function console

## Запуск

```powershell
npm install
npm start
```

Открой `http://127.0.0.1:3000`.

## Настройки PostgreSQL через `.env`

Создай `.env` в корне проекта, рядом с `server.js`. За основу можно взять
`.env.example`:

```dotenv
PGHOST=127.0.0.1
PGPORT=55432
PGDATABASE=schnapsen_66
PGUSER=gameuser
PGPASSWORD=schnapsen_demo
APP_PORT=3000
```

После изменения `.env` перезапусти `npm start`. Переменные окружения Windows
имеют приоритет над значениями в `.env`.

Переключатель светлой/тёмной темы находится в верхней панели, выбор запоминается
в браузере.
