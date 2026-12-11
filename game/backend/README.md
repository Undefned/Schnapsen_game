# Schnapsen 66 — backend

Тонкий ASP.NET Core-бекенд над SQL-функциями схемы `schnapsen`. Вся игровая логика
(колоды, взятки, марььяжи, таймауты, подсчёт очков) уже реализована в `../sql` и
`../functions.sql`; здесь только HTTP-обёртки.

- .NET 10, minimal API
- Npgsql
- Swagger UI
- Ошибки из SQL (`{"error": 401, "message": "..."}`) превращаются в реальные HTTP-статусы

## Запуск локально

Нужен запущенный PostgreSQL из корневого `docker-compose.yaml` (порт `55432`) и .NET SDK 10.

```powershell
cd "C:\University\Databases For Gaming Applications\game"
docker compose up -d postgres

cd backend
dotnet run
```

- API: <http://localhost:8081>
- Swagger: <http://localhost:8081/swagger>

## Запуск в Docker

Из корня проекта:

```powershell
docker compose up -d --build
```

Бекенд поднимется на <http://localhost:8081> (порт меняется переменной `BACKEND_PORT`).
`docker-compose.yaml` уже содержит сервис `backend`.

## Конфигурация

Секретов в коде и `appsettings.json` нет. Бекенд читает корневой `game/.env`
(если запущен из `backend/`, он ищется вверх по дереву каталогов; путь можно
задать явно через `SCHNAPSEN_ENV_FILE`).

| Переменная | По умолчанию | Описание |
|---|---|---|
| `SCHNAPSEN_DB_PASSWORD` | — | пароль PostgreSQL, **берётся из `game/.env`** |
| `PGHOST` | `127.0.0.1` (локально) / `postgres` (в compose) | хост PostgreSQL |
| `PGPORT` | `55432` (локально) / `5432` (в compose) | порт |
| `PGDATABASE` | `schnapsen_66` | база |
| `PGUSER` | `gameuser` | пользователь |
| `PGPASSWORD` | — | пароль, приоритетнее `SCHNAPSEN_DB_PASSWORD` |
| `BACKEND_PORT` | `8081` | внешний порт контейнера (только compose) |
| `SCHNAPSEN_ENV_FILE` | — | явный путь до `.env` |

Приоритет: переменные окружения процесса → `game/.env` → значения по умолчанию.
Также работает стандартная настройка ASP.NET `ConnectionStrings__Postgres` (секрет можно
передать только через окружение, не через `appsettings.json`).

`.env` в корне уже исключён из git (`.gitignore`) и не попадает в образ при
`docker compose build` — в контейнер пароль приходит переменной `PGPASSWORD`.

## Аутентификация

Все игровые и logout-эндпоинты ожидают access-токен в заголовке:

```
Authorization: Bearer <access_token>
```

Токен выдаёт `POST /api/auth/register` или `POST /api/auth/login`
(поля `access_token`, `refresh_token` в ответе). Бекенд сам подставляет его первым
аргументом в SQL-функцию; в теле запроса токен не передаётся.

`POST /api/auth/register` и `POST /api/auth/login` токен не требуют.

## Эндпоинты

| Метод | Путь | SQL-функция | Тело запроса |
|---|---|---|---|
| POST | `/api/auth/register` | `register_user` | `{ "login": "...", "password": "..." }` |
| POST | `/api/auth/login` | `login_user` | `{ "login": "...", "password": "..." }` |
| POST | `/api/auth/logout` | `logout_user` | — |
| POST | `/api/auth/logout-all` | `logout_all_devices` | — |
| POST | `/api/games` | `create_game` | `{ "moveTimeLimit": 30, "pointsToWin": 7 }` |
| GET | `/api/games/available` | `get_available_games` | — |
| GET | `/api/games/{gameId}` | `get_game_state` | — |
| POST | `/api/games/{gameId}/join` | `join_game` | — |
| POST | `/api/games/{gameId}/leave` | `leave_game` | — |
| POST | `/api/games/{gameId}/next-round` | `start_next_round` | — |
| POST | `/api/games/play-card` | `play_card` | `{ "cardId": 12 }` |
| POST | `/api/games/declare-marriage` | `declare_marriage` | `{ "kingCardId": 3, "queenCardId": 4 }` |
| POST | `/api/games/{gameId}/declare-schnapsen` | `declare_schnapsen` | — |
| GET | `/api/health` | — | — |

Ответ — JSONB, который вернула SQL-функция, без дополнительной обёртки.
Если в нём есть поле `error`, HTTP-статус берётся оттуда (`400`, `401`, `403`, `404`, `409`).
Ошибки подключения к базе отдаются как `503`, непойманные исключения — `500`.

Внутренние функции (`check_token`, `generate_tokens`, `get_opponent`, `deal_cards`,
`calculate_trick_winner`, `get_round_result`, `start_round`, `resolve_turn_timeout`)
наружу не выставляются: они вызываются из других SQL-функций.

## Пример

```bash
BASE=http://localhost:8081

# регистрация
curl -s -X POST "$BASE/api/auth/register" \
  -H "Content-Type: application/json" \
  -d '{"login":"anna","password":"anna_password"}'

# создать игру (подставьте access_token из ответа выше)
curl -s -X POST "$BASE/api/games" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"moveTimeLimit":30,"pointsToWin":7}'

# получить состояние игры
curl -s "$BASE/api/games/1" -H "Authorization: Bearer $TOKEN"
```

PowerShell-вариант:

```powershell
$token = "access_token из register/login"
Invoke-RestMethod "http://localhost:8081/api/games/available" `
  -Headers @{ Authorization = "Bearer $token" }
```
