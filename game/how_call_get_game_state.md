BEGIN;
SET LOCAL search_path TO schnapsen, public;

CREATE TEMP TABLE test_players (
    login TEXT PRIMARY KEY,
    access_token TEXT NOT NULL
) ON COMMIT DROP;

CREATE TEMP TABLE test_game (
    game_id INT
) ON COMMIT DROP;

-- Регистрируем Анну и сохраняем выданный токен
WITH response AS MATERIALIZED (
    SELECT schnapsen.register_user('test_anna', 'anna_password') AS result
)
INSERT INTO test_players(login, access_token)
SELECT 'test_anna', result ->> 'access_token'
FROM response;

-- Регистрируем Бориса и сохраняем токен
WITH response AS MATERIALIZED (
    SELECT schnapsen.register_user('test_boris', 'boris_password') AS result
)
INSERT INTO test_players(login, access_token)
SELECT 'test_boris', result ->> 'access_token'
FROM response;

-- Анна создаёт комнату
WITH response AS MATERIALIZED (
    SELECT schnapsen.create_game(
        (SELECT access_token FROM test_players WHERE login = 'test_anna'),
        60,
        7
    ) AS result
)
INSERT INTO test_game(game_id)
SELECT (result ->> 'game_id')::INT
FROM response;

-- Борис подключается; подключение второго игрока запускает раунд и раздачу
SELECT schnapsen.join_game(
    (SELECT access_token FROM test_players WHERE login = 'test_boris'),
    (SELECT game_id FROM test_game)
) AS join_result;

-- Состояние игры для Анны: её карты, игроки, козырь и current_player_id
SELECT schnapsen.get_game_state(
    (SELECT access_token FROM test_players WHERE login = 'test_anna'),
    (SELECT game_id FROM test_game)
) AS anna_game_state;

-- Состояние игры для Бориса: он увидит свои карты
SELECT schnapsen.get_game_state(
    (SELECT access_token FROM test_players WHERE login = 'test_boris'),
    (SELECT game_id FROM test_game)
) AS boris_game_state;

ROLLBACK; // удалить