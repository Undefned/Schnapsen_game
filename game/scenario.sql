BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL search_path TO schnapsen, public;

-- Сквозной интеграционный тест игрового backend-а в одной транзакции.
-- Сценарий использует только таблицы и функции проекта schnapsen.
-- Таблицы и их атрибуты сценарием не изменяются.

TRUNCATE TABLE
    Schnapsen_declarations,
    Round_winner,
    Cards_in_trick,
    Tricks,
    Moves,
    Cards_in_hand,
    Cards,
    Rounds,
    Players,
    Games,
    Tokens,
    Users
RESTART IDENTITY CASCADE;

CREATE TEMP TABLE scenario_users (
    login TEXT PRIMARY KEY,
    password TEXT NOT NULL,
    token TEXT
) ON COMMIT DROP;

CREATE TEMP TABLE scenario_games (
    name TEXT PRIMARY KEY,
    game_id INT
) ON COMMIT DROP;

CREATE TEMP TABLE scenario_cards (
    player_login TEXT PRIMARY KEY,
    first_card_id INT,
    king_card_id INT,
    queen_card_id INT
) ON COMMIT DROP;

-- =====================================================================
-- 001–020. Аутентификация
-- =====================================================================

-- Шаг 001. Пустой логин и пароль.
-- Ожидаем ошибку 400.
SELECT schnapsen.register_user('', '') AS result;

-- Шаг 002. Пустой пароль.
-- Ожидаем ошибку 400.
SELECT schnapsen.register_user('anna', '') AS result;

-- Шаг 003. Регистрируем первого пользователя и сохраняем токен.
WITH response AS MATERIALIZED (
    SELECT schnapsen.register_user('anna', 'anna_password') AS result
), saved AS (
    INSERT INTO scenario_users(login, password, token)
    SELECT 'anna', 'anna_password', result ->> 'access_token'
    FROM response
    RETURNING login
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 004. Регистрируем второго пользователя.
WITH response AS MATERIALIZED (
    SELECT schnapsen.register_user('boris', 'boris_password') AS result
), saved AS (
    INSERT INTO scenario_users(login, password, token)
    SELECT 'boris', 'boris_password', result ->> 'access_token'
    FROM response
    RETURNING login
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 005. Регистрируем наблюдателя, который не входит в игру.
WITH response AS MATERIALIZED (
    SELECT schnapsen.register_user('vera', 'vera_password') AS result
), saved AS (
    INSERT INTO scenario_users(login, password, token)
    SELECT 'vera', 'vera_password', result ->> 'access_token'
    FROM response
    RETURNING login
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 006. Повторная регистрация запрещена.
-- Ожидаем ошибку 409.
SELECT schnapsen.register_user('anna', 'another_password') AS result;

-- Шаг 007. Неверный пароль.
-- Ожидаем ошибку 403.
SELECT schnapsen.login_user('anna', 'wrong_password') AS result;

-- Шаг 008. Успешный вход Анны с отдельного токена.
WITH response AS MATERIALIZED (
    SELECT schnapsen.login_user('anna', 'anna_password') AS result
), saved AS (
    UPDATE scenario_users
    SET token = response.result ->> 'access_token'
    FROM response
    WHERE login = 'anna'
    RETURNING scenario_users.login
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 009. Проверяем пользователей и bcrypt-хеширование паролей.
SELECT jsonb_agg(
    jsonb_build_object(
        'login', login,
        'name', name,
        'password_hash_length', length(password),
        'bcrypt_hash', length(password) BETWEEN 50 AND 100
    )
    ORDER BY login
) AS result
FROM Users;

-- Шаг 010. Проверяем, что токены действительны.
SELECT jsonb_agg(
    jsonb_build_object(
        'login', login,
        'access_valid', access_expires > clock_timestamp(),
        'refresh_valid', refresh_expires > clock_timestamp()
    )
    ORDER BY login, created_at
) AS result
FROM Tokens;

-- Шаг 011. Выход с одного токена.
SELECT schnapsen.logout_user(
    (SELECT token FROM scenario_users WHERE login = 'vera')
) AS result;

-- Шаг 012. Токен после logout_user больше не проходит проверку.
SELECT jsonb_build_object(
    'login_after_logout', schnapsen.check_token(
        (SELECT token FROM scenario_users WHERE login = 'vera')
    )
) AS result;

-- Восстанавливаем токен Веры для дальнейших негативных проверок.
UPDATE scenario_users
SET token = (
    schnapsen.login_user('vera', 'vera_password') ->> 'access_token'
)
WHERE login = 'vera';

-- =====================================================================
-- 021–045. Лобби и игровые комнаты
-- =====================================================================

-- Шаг 021. Невалидный токен не получает список комнат.
-- Ожидаем ошибку 401.
SELECT schnapsen.get_available_games('invalid-token') AS result;

-- Шаг 022. До создания комнат список пуст.
SELECT schnapsen.get_available_games(
    (SELECT token FROM scenario_users WHERE login = 'anna')
) AS result;

-- Шаг 023. Некорректный лимит времени.
-- Ожидаем ошибку 400.
SELECT schnapsen.create_game(
    (SELECT token FROM scenario_users WHERE login = 'anna'),
    0,
    7
) AS result;

-- Шаг 024. Некорректное количество очков до победы.
-- Ожидаем ошибку 400.
SELECT schnapsen.create_game(
    (SELECT token FROM scenario_users WHERE login = 'anna'),
    60,
    0
) AS result;

-- Шаг 025. Анна создаёт комнату.
WITH response AS MATERIALIZED (
    SELECT schnapsen.create_game(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        60,
        1
    ) AS result
), saved AS (
    INSERT INTO scenario_games(name, game_id)
    SELECT 'main', (result ->> 'game_id')::INT
    FROM response
    RETURNING name
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 026. Комната появляется в лобби с одним игроком.
SELECT jsonb_build_object(
    'result', schnapsen.get_available_games(
        (SELECT token FROM scenario_users WHERE login = 'anna')
    ),
    'one_open_room', (
        SELECT jsonb_array_length(schnapsen.get_available_games(
            (SELECT token FROM scenario_users WHERE login = 'anna')
        )) = 1
    )
) AS result;

-- Шаг 027. Вход в несуществующую комнату.
-- Ожидаем ошибку 404.
SELECT schnapsen.join_game(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    2147483647
) AS result;

-- Шаг 028. Наблюдатель не может получить состояние чужой комнаты.
-- Ожидаем ошибку 403.
SELECT schnapsen.get_game_state(
    (SELECT token FROM scenario_users WHERE login = 'vera'),
    (SELECT game_id FROM scenario_games WHERE name = 'main')
) AS result;

-- Шаг 029. Борис подключается; второй игрок автоматически запускает раунд.
SELECT schnapsen.join_game(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'main')
) AS result;

-- Шаг 030. Повторный вход Бориса запрещён.
-- Ожидаем ошибку 409.
SELECT schnapsen.join_game(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'main')
) AS result;

-- Шаг 031. После автостарта заполненная комната исчезает из лобби.
SELECT jsonb_build_object(
    'result', schnapsen.get_available_games(
        (SELECT token FROM scenario_users WHERE login = 'anna')
    ),
    'no_full_rooms', NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(schnapsen.get_available_games(
            (SELECT token FROM scenario_users WHERE login = 'anna')
        )) room
        WHERE (room ->> 'game_id')::INT = (
            SELECT game_id FROM scenario_games WHERE name = 'main'
        )
    )
) AS result;

-- Шаг 032. Проверяем участников, раунд и раздачу.
SELECT jsonb_build_object(
    'players', (
        SELECT jsonb_agg(
            jsonb_build_object(
                'id', player.id,
                'login', player.login,
                'seat_number', player.seat_number,
                'round_score', player.round_score
            )
            ORDER BY player.seat_number
        )
        FROM Players player
        WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
    ),
    'rounds', (
        SELECT count(*)
        FROM Rounds
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
    ),
    'cards_total', (
        SELECT count(*)
        FROM Cards
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
    ),
    'cards_in_hands', (
        SELECT count(*)
        FROM Cards_in_hand hand
        JOIN Players player ON player.id = hand.player_id
        WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
    )
) AS result;

-- =====================================================================
-- 046–075. Начальное состояние и доступ
-- =====================================================================

-- Шаг 046. Анна видит только свои карты и состояние игры.
SELECT schnapsen.get_game_state(
    (SELECT token FROM scenario_users WHERE login = 'anna'),
    (SELECT game_id FROM scenario_games WHERE name = 'main')
) AS result;

-- Шаг 046a. До первого хода очередь у игрока на месте 1.
SELECT jsonb_build_object(
    'current_player_id', state ->> 'current_player_id',
    'expected_player_id', (
        SELECT id
        FROM Players
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
          AND seat_number = 1
    ),
    'passed', (state ->> 'current_player_id')::INT = (
        SELECT id
        FROM Players
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
          AND seat_number = 1
    )
)
FROM (
    SELECT schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS state
) game_state;

-- Шаг 047. Борис видит своё состояние.
SELECT schnapsen.get_game_state(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'main')
) AS result;

-- Шаг 048. Неверный токен не получает состояние.
-- Ожидаем ошибку 401.
WITH response AS MATERIALIZED (
    SELECT schnapsen.get_game_state(
        'invalid-token',
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS result
)
SELECT jsonb_build_object(
    'result', result,
    'passed', result ->> 'error' = '401'
)
FROM response;

-- Шаг 049. Сохраняем реальные карты для детерминированных ходов.
INSERT INTO scenario_cards(player_login, first_card_id, king_card_id, queen_card_id)
SELECT
    player.login,
    (
        SELECT hand.card_id
        FROM Cards_in_hand hand
        WHERE hand.player_id = player.id
        ORDER BY hand.card_id
        LIMIT 1
    ),
    (
        SELECT hand.card_id
        FROM Cards_in_hand hand
        JOIN Cards card ON card.id = hand.card_id
        WHERE hand.player_id = player.id
          AND card.rank = 'K'
        ORDER BY hand.card_id
        LIMIT 1
    ),
    (
        SELECT hand.card_id
        FROM Cards_in_hand hand
        JOIN Cards card ON card.id = hand.card_id
        WHERE hand.player_id = player.id
          AND card.rank = 'Q'
        ORDER BY hand.card_id
        LIMIT 1
    )
FROM Players player
WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main');

SELECT * FROM scenario_cards ORDER BY player_login;

-- Шаг 050. Борис не может ходить первым.
-- Ожидаем ошибку 409.
SELECT schnapsen.play_card(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'main'),
    (SELECT first_card_id FROM scenario_cards WHERE player_login = 'boris')
) AS result;

-- Шаг 051. Карта Анны принадлежит ей и может быть сыграна первой.
SELECT schnapsen.play_card(
    (SELECT token FROM scenario_users WHERE login = 'anna'),
    (SELECT game_id FROM scenario_games WHERE name = 'main'),
    (SELECT first_card_id FROM scenario_cards WHERE player_login = 'anna')
) AS result;

-- Шаг 051a. После первой карты очередь переходит к Борису.
SELECT jsonb_build_object(
    'current_player_id', state ->> 'current_player_id',
    'expected_player_id', (
        SELECT id
        FROM Players
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
          AND login = 'boris'
    ),
    'passed', (state ->> 'current_player_id')::INT = (
        SELECT id
        FROM Players
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
          AND login = 'boris'
    )
)
FROM (
    SELECT schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS state
) game_state;

-- Шаг 052. Анна не может сыграть вторую карту подряд.
-- Берём любую карту, которая реально ещё на руке: раздача случайна.
-- Ожидаем ошибку 409.
SELECT schnapsen.play_card(
    (SELECT token FROM scenario_users WHERE login = 'anna'),
    (SELECT game_id FROM scenario_games WHERE name = 'main'),
    (
        SELECT hand.card_id
        FROM Cards_in_hand hand
        JOIN Players player ON player.id = hand.player_id
        WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
          AND player.login = 'anna'
        ORDER BY hand.card_id
        LIMIT 1
    )
) AS result;

-- Шаг 053. Борис отвечает своей картой.
SELECT schnapsen.play_card(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'main'),
    (SELECT first_card_id FROM scenario_cards WHERE player_login = 'boris')
) AS result;

-- Шаг 053a. После завершения взятки первым ходит её победитель.
SELECT jsonb_build_object(
    'current_player_id', state ->> 'current_player_id',
    'last_trick_winner_id', state -> 'last_completed_trick' ->> 'winner_player_id',
    'passed', (state ->> 'current_player_id')::INT =
              ((state -> 'last_completed_trick' ->> 'winner_player_id')::INT)
)
FROM (
    SELECT schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS state
) game_state;

-- Шаг 054. Сверяем запись взятки, карты и очки.
SELECT jsonb_build_object(
    'tricks', (
        SELECT jsonb_agg(
            jsonb_build_object(
                'trick_id', trick.id,
                'winner_id', trick.winner_id,
                'cards', (
                    SELECT jsonb_agg(trick_card.card_id ORDER BY trick_card.card_id)
                    FROM Cards_in_trick trick_card
                    WHERE trick_card.trick_id = trick.id
                )
            )
            ORDER BY trick.id
        )
        FROM Tricks trick
        WHERE trick.round_id = (
            SELECT max(id) FROM Rounds
            WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
        )
    ),
    'players', (
        SELECT jsonb_agg(
            jsonb_build_object('login', player.login, 'round_score', player.round_score)
            ORDER BY player.seat_number
        )
        FROM Players player
        WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
    )
) AS result;

-- =====================================================================
-- 076–105. Марьяж
-- =====================================================================

-- Шаг 076. Перед марьяжем проверяем наличие короля и дамы.
SELECT jsonb_build_object(
    'anna_king', (SELECT king_card_id FROM scenario_cards WHERE player_login = 'anna'),
    'anna_queen', (SELECT queen_card_id FROM scenario_cards WHERE player_login = 'anna'),
    'anna_king_in_hand', EXISTS (
        SELECT 1
        FROM Cards_in_hand hand
        WHERE hand.card_id = (SELECT king_card_id FROM scenario_cards WHERE player_login = 'anna')
    ),
    'anna_queen_in_hand', EXISTS (
        SELECT 1
        FROM Cards_in_hand hand
        WHERE hand.card_id = (SELECT queen_card_id FROM scenario_cards WHERE player_login = 'anna')
    )
) AS result;

-- Шаг 077. Марьяж объявляет текущий ведущий, только если у него на руке
-- есть король и дама одной масти. Раздача случайна, поэтому иначе шаг
-- пропускается с явным статусом skipped.
SELECT COALESCE(
    (
        SELECT schnapsen.declare_marriage(
            pair.token,
            (SELECT game_id FROM scenario_games WHERE name = 'main'),
            pair.king_id,
            pair.queen_id
        )
        FROM (
            SELECT
                users.token,
                king_hand.card_id AS king_id,
                queen_hand.card_id AS queen_id
            FROM Cards_in_hand king_hand
            JOIN Cards king_card
              ON king_card.id = king_hand.card_id
             AND king_card.rank = 'K'
            JOIN Cards_in_hand queen_hand
              ON queen_hand.player_id = king_hand.player_id
            JOIN Cards queen_card
              ON queen_card.id = queen_hand.card_id
             AND queen_card.rank = 'Q'
             AND queen_card.suit = king_card.suit
            JOIN Players player ON player.id = king_hand.player_id
            JOIN scenario_users users ON users.login = player.login
            WHERE player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
              AND player.id = (
                  SELECT trick.winner_id
                  FROM Tricks trick
                  WHERE trick.round_id = (
                      SELECT max(id) FROM Rounds
                      WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
                  )
                  ORDER BY trick.id DESC
                  LIMIT 1
              )
            ORDER BY king_card.suit
            LIMIT 1
        ) pair
    ),
    jsonb_build_object(
        'status', 'skipped',
        'reason', 'у текущего ведущего нет пары K+Q одной масти'
    )
) AS result;

-- Шаг 077a. Если марьяж принят, он остаётся текущей незавершённой взяткой:
-- в current_trick две карты, is_marriage = true, ходит соперник.
SELECT jsonb_build_object(
    'current_trick', state -> 'current_trick',
    'current_player_id', state ->> 'current_player_id',
    'marriage_pending', EXISTS (
        SELECT 1
        FROM Schnapsen_declarations declaration
        WHERE declaration.round_id = (state ->> 'round_id')::INT
    ),
    'passed', CASE
        WHEN EXISTS (
            SELECT 1
            FROM Schnapsen_declarations declaration
            WHERE declaration.round_id = (state ->> 'round_id')::INT
        ) THEN
            state -> 'current_trick' ->> 'is_marriage' = 'true'
            AND jsonb_array_length(state -> 'current_trick' -> 'cards') = 2
            AND (state ->> 'current_player_id')::INT = (
                SELECT opponent.id
                FROM Schnapsen_declarations declaration
                JOIN Players declarer ON declarer.id = declaration.player_id
                JOIN Players opponent
                  ON opponent.game_id = declarer.game_id
                 AND opponent.id <> declarer.id
                WHERE declaration.round_id = (state ->> 'round_id')::INT
                LIMIT 1
            )
        ELSE TRUE
    END
)
FROM (
    SELECT schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS state
) game_state;

-- Шаг 077b. Второй марьяж в том же ходу запрещён, даже если у объявившего
-- есть ещё пара K+Q. В следующем ходу марьяж снова разрешён.
SELECT COALESCE(
    (
        SELECT schnapsen.declare_marriage(
            users.token,
            (SELECT game_id FROM scenario_games WHERE name = 'main'),
            couple.king_id,
            couple.queen_id
        )
        FROM (
            SELECT
                hand.player_id,
                max(card.id) FILTER (WHERE card.rank = 'K') AS king_id,
                max(card.id) FILTER (WHERE card.rank = 'Q') AS queen_id
            FROM Cards_in_hand hand
            JOIN Cards card ON card.id = hand.card_id
            WHERE hand.player_id IN (
                SELECT declaration.player_id
                FROM Schnapsen_declarations declaration
                WHERE declaration.round_id = (
                    SELECT max(id) FROM Rounds
                    WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
                )
                  AND declaration.point_declared IN (20, 40)
            )
            GROUP BY hand.player_id
            HAVING count(*) FILTER (WHERE card.rank IN ('K', 'Q')) >= 2
            LIMIT 1
        ) couple
        JOIN Players player ON player.id = couple.player_id
        JOIN scenario_users users ON users.login = player.login
    ),
    jsonb_build_object(
        'status', 'skipped',
        'reason', 'у объявившего нет второй пары K+Q одной масти'
    )
) AS result;

-- Шаг 078. Скрытое состояние после попытки марьяжа.
SELECT jsonb_build_object(
    'declarations', (SELECT count(*) FROM Schnapsen_declarations),
    'cards_in_tricks', (
        SELECT count(*)
        FROM Cards_in_trick trick_card
        JOIN Tricks trick ON trick.id = trick_card.trick_id
        WHERE trick.round_id = (
            SELECT max(id) FROM Rounds
            WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
        )
    )
) AS result;

-- Шаг 079. Повторный марьяж в следующем ходу (после завершения марьяжной
-- взятки) разрешён: ограничение действует только на один ход, а не на весь
-- раунд. Если шаг 077 пропущен, шаг тоже пропускается.
SELECT COALESCE(
    (
        SELECT schnapsen.declare_marriage(
            users.token,
            (SELECT game_id FROM scenario_games WHERE name = 'main'),
            couple.king_id,
            couple.queen_id
        )
        FROM (
            SELECT
                declaration.player_id,
                max(trick_card.card_id) FILTER (WHERE card.rank = 'K') AS king_id,
                max(trick_card.card_id) FILTER (WHERE card.rank = 'Q') AS queen_id
            FROM Schnapsen_declarations declaration
            JOIN Tricks trick ON trick.round_id = declaration.round_id
            JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
            JOIN Cards card ON card.id = trick_card.card_id
            WHERE declaration.round_id = (
                SELECT max(id) FROM Rounds
                WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
            )
              AND declaration.point_declared IN (20, 40)
            GROUP BY declaration.player_id, trick.id
            HAVING count(*) = 2
            LIMIT 1
        ) couple
        JOIN Players player ON player.id = couple.player_id
        JOIN scenario_users users ON users.login = player.login
    ),
    jsonb_build_object(
        'status', 'skipped',
        'reason', 'марьяж в этом раунде не объявлялся'
    )
) AS result;

-- =====================================================================
-- 106–130. Шнапс и ошибки действий
-- =====================================================================

-- Шаг 106. Шнапс можно объявить только сразу после завершённой взятки
-- (не во время незавершённой взятки/марьяжа) и только победителем этой
-- взятки. Если вызов сейчас допустим — проверяем отказ. Если нет — шаг
-- пропускается, чтобы ложный шнапс не завершил раунд.
WITH context AS (
    SELECT
        (SELECT game_id FROM scenario_games WHERE name = 'main') AS game_id,
        (
            SELECT id FROM Rounds
            WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
            ORDER BY round_number DESC
            LIMIT 1
        ) AS round_id,
        (
            SELECT id FROM Players
            WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'main')
              AND login = 'anna'
        ) AS anna_id
), state AS (
    SELECT
        context.*,
        NOT (
            EXISTS (
                SELECT 1
                FROM Tricks trick
                LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
                WHERE trick.round_id = context.round_id
                GROUP BY trick.id
                HAVING count(trick_card.card_id) < 2
            )
            OR EXISTS (
                SELECT 1
                FROM Schnapsen_declarations declaration
                WHERE declaration.round_id = context.round_id
                  AND declaration.point_declared IN (20, 40)
            )
            OR NOT EXISTS (
                SELECT 1
                FROM Tricks trick
                WHERE trick.round_id = context.round_id
                  AND trick.id = (
                      SELECT max(id) FROM Tricks
                      WHERE round_id = context.round_id
                  )
                  AND trick.winner_id = context.anna_id
            )
        ) AS should_refuse
    FROM context
)
SELECT COALESCE(
    (
        SELECT schnapsen.declare_schnapsen(
            (SELECT token FROM scenario_users WHERE login = 'anna'),
            state.game_id
        )
        FROM state
        WHERE state.should_refuse
    ),
    jsonb_build_object(
        'status', 'skipped',
        'reason', 'шнапс сейчас допустим и мог бы завершить раунд'
    )
) AS result;

-- Шаг 107. Нельзя сыграть карту, которой нет на руке. Ходит текущий игрок,
-- поэтому берём его токен: иначе функция может вернуть 409 вместо 400.
-- Ожидаем ошибку 400.
WITH state AS MATERIALIZED (
    SELECT schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'anna'),
        (SELECT game_id FROM scenario_games WHERE name = 'main')
    ) AS state
)
SELECT schnapsen.play_card(
    users.token,
    (SELECT game_id FROM scenario_games WHERE name = 'main'),
    999999
) AS result
FROM state
JOIN scenario_users users ON users.login = (
    SELECT player.login
    FROM Players player
    WHERE player.id = (state.state ->> 'current_player_id')::INT
);

-- Шаг 108. Несуществующая комната не принимается ни одной функцией.
SELECT jsonb_build_object(
    'join', schnapsen.join_game(
        (SELECT token FROM scenario_users WHERE login = 'vera'),
        999999
    ),
    'state', schnapsen.get_game_state(
        (SELECT token FROM scenario_users WHERE login = 'vera'),
        999999
    )
) AS result;

-- =====================================================================
-- 131–155. Технический выход и сверка результата
-- =====================================================================

-- Создаём отдельную комнату для проверки выхода до начала игры.
WITH response AS MATERIALIZED (
    SELECT schnapsen.create_game(
        (SELECT token FROM scenario_users WHERE login = 'vera'),
        60,
        1
    ) AS result
), saved AS (
    INSERT INTO scenario_games(name, game_id)
    SELECT 'leave_test', (result ->> 'game_id')::INT
    FROM response
    RETURNING name
)
SELECT response.result
FROM response
CROSS JOIN saved;

-- Шаг 132. Выход из комнаты с одним игроком удаляет его участие.
SELECT schnapsen.leave_game(
    (SELECT token FROM scenario_users WHERE login = 'vera'),
    (SELECT game_id FROM scenario_games WHERE name = 'leave_test')
) AS result;

-- Шаг 133. Проверяем, что тестовая комната снова доступна/пуста.
SELECT jsonb_build_object(
    'players_count', (
        SELECT count(*)
        FROM Players
        WHERE game_id = (SELECT game_id FROM scenario_games WHERE name = 'leave_test')
    ),
    'lobby', schnapsen.get_available_games(
        (SELECT token FROM scenario_users WHERE login = 'anna')
    )
) AS result;

-- Отдельная комната для проверки серверного тайм-аута.
WITH response AS MATERIALIZED (
    SELECT schnapsen.create_game(
        (SELECT token FROM scenario_users WHERE login = 'vera'),
        60,
        1
    ) AS result
), saved AS (
    INSERT INTO scenario_games(name, game_id)
    SELECT 'timeout_test', (result ->> 'game_id')::INT
    FROM response
    RETURNING name
)
SELECT response.result
FROM response
CROSS JOIN saved;

SELECT schnapsen.join_game(
    (SELECT token FROM scenario_users WHERE login = 'boris'),
    (SELECT game_id FROM scenario_games WHERE name = 'timeout_test')
) AS timeout_test_started;

-- Имитируем истечение лимита: серверный start_time сдвигается назад.
UPDATE Moves move
SET start_time = clock_timestamp() - INTERVAL '61 seconds'
FROM Players player
WHERE player.id = move.player_id
  AND player.game_id = (SELECT game_id FROM scenario_games WHERE name = 'timeout_test');

-- Запрос состояния обнаруживает тайм-аут и записывает технического победителя.
SELECT schnapsen.get_game_state(
    (SELECT token FROM scenario_users WHERE login = 'vera'),
    (SELECT game_id FROM scenario_games WHERE name = 'timeout_test')
) AS timeout_game_state;

SELECT jsonb_build_object(
    'round_winner_recorded', EXISTS (
        SELECT 1
        FROM Round_winner winner
        JOIN Rounds round_data ON round_data.id = winner.round_id
        WHERE round_data.game_id = (SELECT game_id FROM scenario_games WHERE name = 'timeout_test')
    ),
    'round_winner_login', (
        SELECT player.login
        FROM Round_winner winner
        JOIN Rounds round_data ON round_data.id = winner.round_id
        JOIN Players player ON player.id = winner.player_id
        WHERE round_data.game_id = (SELECT game_id FROM scenario_games WHERE name = 'timeout_test')
    )
) AS timeout_result_check;

-- Шаг 134. Прямое состояние основной игры перед завершением сценария.
SELECT jsonb_build_object(
    'games', (SELECT count(*) FROM Games),
    'players', (SELECT count(*) FROM Players),
    'rounds', (SELECT count(*) FROM Rounds),
    'moves', (SELECT count(*) FROM Moves),
    'tricks', (SELECT count(*) FROM Tricks),
    'cards_in_hands', (SELECT count(*) FROM Cards_in_hand),
    'cards_in_tricks', (SELECT count(*) FROM Cards_in_trick),
    'round_winners', (SELECT count(*) FROM Round_winner),
    'declarations', (SELECT count(*) FROM Schnapsen_declarations)
) AS result;

-- Шаг 135. Выход из приложения удаляет токен, но не игровые записи.
SELECT schnapsen.logout_all_devices(
    (SELECT token FROM scenario_users WHERE login = 'anna')
) AS result;

SELECT jsonb_build_object(
    'anna_tokens', (
        SELECT count(*) FROM Tokens WHERE login = 'anna'
    ),
    'old_token_rejected', (
        schnapsen.get_game_state(
            (SELECT token FROM scenario_users WHERE login = 'anna'),
            (SELECT game_id FROM scenario_games WHERE name = 'main')
        ) ->> 'error' = '401'
    ),
    'games_remain', (SELECT count(*) FROM Games),
    'rounds_remain', (SELECT count(*) FROM Rounds)
) AS result;

COMMIT;
