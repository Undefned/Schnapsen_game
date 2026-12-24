-- Собирает состояние игры до первого хода: игроки, их карты на руке
-- (если раздача уже произошла) и счёт по раундам.
-- Используется get_game_state (только когда раунд ещё не начался) и
-- get_lobby_state. Существующую схему не меняет.
CREATE OR REPLACE FUNCTION schnapsen.get_pre_round_state(
    p_access_token TEXT,
    p_game_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_player_id INT;
    v_players JSONB;
    v_cards JSONB;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Games WHERE id = p_game_id) THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    IF v_player_id IS NULL THEN
        RETURN jsonb_build_object('error', 403, 'message', 'Вы не участник этой игры');
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'player_id', player.id,
        'login', player.login,
        'seat_number', player.seat_number,
        'round_score', player.round_score,
        'cards_count', (SELECT count(*) FROM Cards_in_hand hand WHERE hand.player_id = player.id),
        'rounds_won', (SELECT count(*)
                       FROM Round_winner winner
                       JOIN Rounds round_data ON round_data.id = winner.round_id
                       WHERE round_data.game_id = p_game_id
                         AND winner.player_id = player.id)
    ) ORDER BY player.seat_number), '[]'::jsonb)
    INTO v_players
    FROM Players player
    WHERE player.game_id = p_game_id;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'card_id', card.id,
                'rank', card.rank,
                'suit', card.suit,
                'points', rank_data.points
            )
            ORDER BY card.id
        ),
        '[]'::jsonb
    )
    INTO v_cards
    FROM Cards_in_hand hand
    JOIN Cards card ON card.id = hand.card_id
    JOIN Ranks rank_data ON rank_data.rank = card.rank
    WHERE hand.player_id = v_player_id;

    RETURN jsonb_build_object(
        'game_id', p_game_id,
        'status', 'waiting_for_opponent',
        'move_time_limit', (SELECT move_time_limit FROM Games WHERE id = p_game_id),
        'points_to_win', (SELECT points_to_win FROM Games WHERE id = p_game_id),
        'my_player_id', v_player_id,
        'my_cards', v_cards,
        'my_score', (SELECT round_score FROM Players WHERE id = v_player_id),
        'players', v_players,
        'players_count', jsonb_array_length(v_players),
        'remaining_seconds', NULL,
        'current_player_id', NULL
    );
END
$$;

-- Сводка по всем играм пользователя: открытая комната, текущая игра,
-- последний результат. Лобби использует её для «Продолжить игру».
CREATE OR REPLACE FUNCTION schnapsen.get_lobby_state(p_access_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_games JSONB;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'game_id', summary.game_id,
                'status', summary.game_status,
                'players_count', summary.players_count,
                'players', summary.players,
                'points_to_win', summary.points_to_win,
                'move_time_limit', summary.move_time_limit,
                'round_number', summary.round_number,
                'round_status', summary.round_status,
                'round_winner_player_id', summary.round_winner_player_id,
                'game_points', summary.game_points,
                'my_player_id', summary.my_player_id,
                'my_rounds_won', summary.my_rounds_won
            )
            ORDER BY summary.game_id DESC
        ),
        '[]'::jsonb
    )
    INTO v_games
    FROM (
        SELECT
            game.id AS game_id,
            CASE
                WHEN round_data.id IS NULL THEN 'waiting_for_opponent'
                WHEN EXISTS (SELECT 1 FROM Game_winner gw WHERE gw.game_id = game.id) THEN 'game_finished'
                WHEN round_result ->> 'status' = 'in_progress' THEN 'in_progress'
                WHEN round_result ->> 'status' = 'game_finished' THEN 'game_finished'
                ELSE 'round_finished'
            END AS game_status,
            (SELECT count(*) FROM Players player WHERE player.game_id = game.id) AS players_count,
            (
                SELECT jsonb_agg(jsonb_build_object(
                    'login', player.login,
                    'player_id', player.id,
                    'seat_number', player.seat_number,
                    'rounds_won', CASE
                        WHEN EXISTS (
                            SELECT 1 FROM Game_winner gw
                            WHERE gw.game_id = game.id AND gw.player_id = player.id
                        ) THEN game.points_to_win
                        ELSE (SELECT count(*)
                              FROM Round_winner winner
                              JOIN Rounds won_round ON won_round.id = winner.round_id
                              WHERE won_round.game_id = game.id
                                AND winner.player_id = player.id)
                    END
                ) ORDER BY player.seat_number)
                FROM Players player
                WHERE player.game_id = game.id
            ) AS players,
            game.points_to_win,
            game.move_time_limit,
            round_data.round_number,
            round_result ->> 'status' AS round_status,
            (round_result ->> 'round_winner_player_id')::INT AS round_winner_player_id,
            (round_result ->> 'game_points')::INT AS game_points,
            my_player.id AS my_player_id,
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM Game_winner gw
                    WHERE gw.game_id = game.id AND gw.player_id = my_player.id
                ) THEN game.points_to_win
                ELSE (SELECT count(*)
                      FROM Round_winner winner
                      JOIN Rounds won_round ON won_round.id = winner.round_id
                      WHERE won_round.game_id = game.id
                        AND winner.player_id = my_player.id)
            END AS my_rounds_won
        FROM Players my_player
        JOIN Games game ON game.id = my_player.game_id
        LEFT JOIN LATERAL (
            SELECT latest_round.id, latest_round.round_number
            FROM Rounds latest_round
            WHERE latest_round.game_id = game.id
            ORDER BY latest_round.round_number DESC
            LIMIT 1
        ) round_data ON TRUE
        LEFT JOIN LATERAL (
            SELECT get_round_result(game.id, round_data.id) AS result
            WHERE round_data.id IS NOT NULL
        ) computed ON TRUE
        CROSS JOIN LATERAL (
            SELECT computed.result AS round_result
        ) round_state
        WHERE my_player.login = v_user_login
          -- Показываем все игры пользователя: открытые комнаты, идущие и завершённые.
          -- Открытые (без раунда) игры больше не скрываются.
    ) summary;

    RETURN jsonb_build_object('games', v_games);
END
$$;
