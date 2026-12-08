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

## Запуск в Docker Compose

Тестер собирается из `functions-tester` и запускается сервисом
`functions-tester` в compose-файле `game/docker-compose.yaml`. Скопируй
`game/.env.example` в `game/.env`, задай пароль PostgreSQL и данные Basic Auth,
затем выполни:

```powershell
docker compose up -d --build
```

Открой `http://SERVER_IP:3000` или порт из `TESTER_PORT`. PostgreSQL внутри
Compose доступен тестеру по имени сервиса `postgres`, поэтому `PGHOST` для
контейнера не должен быть `127.0.0.1`.

В контейнере сервер слушает `0.0.0.0:3000`, чтобы Docker port mapping и Nginx
могли направлять к нему запросы. Для локального запуска адрес можно
переопределить через `APP_HOST`. SQL редактор использует CodeMirror с
PostgreSQL-подсветкой, управляемой кареткой и выделением.

На вкладке «SQL-запросы» есть редактор произвольного SQL. Допускается несколько
команд, сочетание `Ctrl+Enter` выполняет запрос. Перед потенциально изменяющими
операциями появляется встроенное подтверждение. Запрос выполняется от имени
пользователя PostgreSQL из `.env`, поэтому все его права доступны редактору.
Время выполнения одной SQL-команды ограничено 30 секундами.
