# Schnapsen 66 — инструкция по запуску

Проект содержит PostgreSQL-схему, SQL-функции игрового backend-а и интеграционный сценарий проверки.

## Структура проекта

```text
schema.sql       создание схемы и таблиц
functions.sql    подключение всех SQL-функций в правильном порядке
scenario.sql     сквозной интеграционный сценарий
sql/             отдельные файлы функций
docker-compose.yaml
```

## Требования

- Docker Desktop;
- PowerShell;
- запущенный Docker Engine;
- рабочая папка проекта:

```powershell
cd "C:\University\Databases For Gaming Applications\game"
```

## Запуск PostgreSQL

Из папки проекта выполни:

```powershell
docker compose up -d
```

Проверить контейнер:

```powershell
docker ps --format "{{.Names}} {{.Status}}"
```

Ожидается контейнер с именем вроде:

```text
schnapsen-66-postgres-1
```

Имя контейнера может отличаться. В дальнейших командах замени его на фактическое имя.

Проверить готовность PostgreSQL:

```powershell
docker exec schnapsen-66-postgres-1 pg_isready -U gameuser -d schnapsen_66
```

Ожидаемый результат содержит `accepting connections`.

## Подключение из pgAdmin

Создай сервер с такими параметрами:

| Поле | Значение |
|---|---|
| Host name/address | `127.0.0.1` |
| Port | `55432` |
| Maintenance database | `schnapsen_66` |
| Username | `gameuser` |
| Password | `schnapsen_demo` |

Пароль может отличаться, если задана переменная `SCHNAPSEN_DB_PASSWORD`.

Проверка подключения:

```sql
SELECT current_database(), current_user, current_schema();
```

## Полная установка в новую базу

При первом запуске Docker контейнер автоматически выполняет:

1. `schema.sql`;
2. `functions.sql`.

Это настроено в `docker-compose.yaml` через `docker-entrypoint-initdb.d`.

Важно: PostgreSQL выполняет init-файлы только при создании нового Docker volume. Если volume уже существует, повторный `docker compose up` не переустанавливает схему.

## Обновление только функций

Это основной способ применить изменения в функциях без пересоздания таблиц.

### Способ через копирование файлов в контейнер

Сначала скопируй папку `sql` и сборочный файл:

```powershell
docker cp ".\sql" "schnapsen-66-postgres-1:/tmp/sql"
docker cp ".\functions.sql" "schnapsen-66-postgres-1:/tmp/functions.sql"
```

Затем выполни:

```powershell
docker exec -i schnapsen-66-postgres-1 psql `
  -U gameuser `
  -d schnapsen_66 `
  -f /tmp/functions.sql
```

Команды `\ir` внутри `functions.sql` найдут файлы по путям:

```text
/tmp/sql/helpers/...
/tmp/sql/auth/...
/tmp/sql/game/...
/tmp/sql/actions/...
```

Если папка уже копировалась раньше, повтори `docker cp`, чтобы в контейнер попали последние изменения.

### Быстрый вариант после копирования

Если папка `sql` и файл уже находятся в `/tmp`, достаточно:

```powershell
docker exec -i schnapsen-66-postgres-1 psql `
  -U gameuser `
  -d schnapsen_66 `
  -f /tmp/functions.sql
```

Успешное обновление выглядит так:

```text
CREATE FUNCTION
CREATE FUNCTION
...
```

Количество строк должно соответствовать количеству подключённых файлов функций в `functions.sql`.

## Почему нельзя передавать только functions.sql через pipe

Такая команда передаёт содержимое `functions.sql`, но не передаёт папку `sql` в контейнер:

```powershell
Get-Content ".\functions.sql" -Encoding UTF8 |
    docker exec -i schnapsen-66-postgres-1 psql -U gameuser -d schnapsen_66
```

Внутри файла есть команды:

```sql
\ir sql/helpers/check_token.sql
```

PostgreSQL внутри контейнера пытается найти эти файлы в своей файловой системе и получает:

```text
No such file or directory
```

Поэтому для `\ir` нужно либо копировать папку `sql` в контейнер, либо объединять файлы локально в один SQL-поток.

## Обновление схемы

Обычное обновление функций **не требует** повторного запуска `schema.sql`.

Не запускай `schema.sql` поверх уже созданной базы без необходимости: команды `CREATE TABLE` могут завершиться ошибками о существующих таблицах.

Текущий проект не требует изменения атрибутов таблиц для обновления функций.

Если нужна полностью чистая тестовая база, безопаснее создать отдельную базу или удалить тестовый Docker volume только после явного решения о потере данных.

## Запуск интеграционного сценария

Сценарий находится в:

```text
scenario.sql
```

Он выполняется в одной транзакции и в начале очищает игровые данные через `TRUNCATE`.

### Через Docker

Перед запуском передай актуальный файл сценария в контейнер:

```powershell
docker cp ".\scenario.sql" "schnapsen-66-postgres-1:/tmp/scenario.sql"
```

Запусти его:

```powershell
docker exec -i schnapsen-66-postgres-1 psql `
  -v ON_ERROR_STOP=1 `
  -U gameuser `
  -d schnapsen_66 `
  -f /tmp/scenario.sql
```

`ON_ERROR_STOP=1` останавливает выполнение на первой SQL-ошибке. Это удобно для проверки сценария.

### Через pgAdmin

1. Открой Query Tool для базы `schnapsen_66`.
2. Открой файл `scenario.sql` через **File → Open**.
3. Выполни весь файл.
4. Проверь результаты отдельных `SELECT` в панели Data Output.

Для сценария не используй `\ir`: он нужен только для сборки функций.

## Проверка установленных функций

В pgAdmin или через `psql`:

```sql
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'schnapsen'
ORDER BY p.proname;
```

Проверить конкретно функцию лобби:

```sql
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'schnapsen'
  AND p.proname = 'get_available_games';
```

Ожидается аргумент:

```text
p_access_token text
```

Проверить количество функций:

```sql
SELECT count(*) AS functions_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'schnapsen';
```

## Проверка таблиц

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'schnapsen'
ORDER BY table_name;
```

## Проверка лобби вручную

После регистрации и создания комнаты:

```sql
SELECT schnapsen.get_available_games('ACCESS_TOKEN');
```

В лобби должны попадать комнаты ровно с одним игроком. Заполненная комната с двумя игроками не должна возвращаться.

## Проверка bcrypt

После регистрации пользователя:

```sql
SELECT login, length(password) AS password_hash_length
FROM schnapsen.Users;
```

Для bcrypt длина обычно около 60 символов и начинается с `$2`.

Проверить тип хеша:

```sql
SELECT login, password LIKE '$2%' AS is_bcrypt
FROM schnapsen.Users;
```

## Перезапуск с чистым volume

Эта операция удаляет данные PostgreSQL из Docker volume. Используй её только для тестовой базы:

```powershell
docker compose down -v
docker compose up -d
```

После этого init-скрипты снова выполнятся автоматически:

- `schema.sql`;
- `functions.sql`.

## Остановка контейнера

```powershell
docker compose down
```

Остановка контейнера не удаляет volume и данные.

## Запуск игрового frontend-а в Docker

Игровой React/Vite frontend из папки `front` собирается отдельным Docker-образом
и раздаётся через Nginx. Он запускается тем же compose-файлом, что PostgreSQL и
тестер функций:

```powershell
docker compose up -d --build
```

После запуска:

```text
Игровой frontend: http://SERVER_IP:8080
Тестер функций:    http://SERVER_IP:3000
```

Порты можно изменить в общем файле `game/.env` через `FRONT_PORT` и
`TESTER_PORT`. Frontend собирается из `game/front`, а тестер — из
`game/functions-tester`.

## Локальная консоль функций

В проект добавлена браузерная консоль для ручного вызова функций PostgreSQL. Она
работает через небольшой Node.js backend: браузер не подключается к PostgreSQL
напрямую, а пароль не попадает в клиентский JavaScript.

Требования:

- Node.js 18 или новее;
- запущенный PostgreSQL из Docker Compose;
- установленные npm-зависимости.

Первый запуск из папки проекта:

```powershell
npm install
npm start
```

Открой в браузере:

```text
http://127.0.0.1:3000
```

По умолчанию backend использует параметры из `docker-compose.yaml`:

```text
host=127.0.0.1
port=55432
database=schnapsen_66
user=gameuser
password=schnapsen_demo
```

Если пароль или порт отличаются, задай переменные PowerShell перед запуском:

```powershell
$env:PGPASSWORD = "текущий_пароль"
$env:PGPORT = "55432"
npm start
```

Дополнительные переменные: `PGHOST`, `PGDATABASE`, `PGUSER`, `APP_PORT`.
Консоль автоматически читает сигнатуры доступных функций из PostgreSQL, а
описания и примеры параметров находятся в `function-descriptions.json`.
Запускаются только перечисленные Schnapsen-функции; произвольный SQL endpoint
не принимает. Изменяющие функции показывают предупреждение, но выполняются и
фиксируются сразу после подтверждения.


```sql
TRUNCATE TABLE
    schnapsen.Schnapsen_declarations,
    schnapsen.Round_winner,
    schnapsen.Cards_in_trick,
    schnapsen.Tricks,
    schnapsen.Moves,
    schnapsen.Cards_in_hand,
    schnapsen.Cards,
    schnapsen.Rounds,
    schnapsen.Players,
    schnapsen.Games,
    schnapsen.Tokens,
    schnapsen.Users,
    schnapsen.Ranks
RESTART IDENTITY CASCADE;
```
