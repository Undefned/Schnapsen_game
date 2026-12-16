-- Победитель матча, если матч завершён не по набору points_to_win раундов (например, сдача в leave_game).
-- Если записи нет — победитель матча определяется по числу выигранных раундов (Round_winner >= points_to_win).
-- Создаётся здесь же (IF NOT EXISTS), чтобы не менять schema.sql.
CREATE TABLE IF NOT EXISTS schnapsen.Game_winner (
    game_id INT PRIMARY KEY REFERENCES schnapsen.Games(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    player_id INT NOT NULL REFERENCES schnapsen.Players(id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    reason VARCHAR(30) NOT NULL DEFAULT 'left_game',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE OR REPLACE FUNCTION schnapsen.leave_game(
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
    v_opponent_id INT;
    v_round_id INT;
    v_game_points INT;
    v_points_to_win INT;
    v_round_result JSONB;
BEGIN
    PERFORM 1
    FROM Games
    WHERE id = p_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    v_user_login := check_token(p_access_token);

    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    IF v_player_id IS NULL THEN
        RETURN jsonb_build_object('error', 404, 'Игрок не найден в игре');
    END IF;

    SELECT id
    INTO v_opponent_id
    FROM Players
    WHERE game_id = p_game_id
      AND id <> v_player_id
    LIMIT 1;

    -- В комнате один игрок (соперник ещё не присоединился): просто выходим из комнаты.
    IF v_opponent_id IS NULL THEN
        DELETE FROM Players
        WHERE id = v_player_id;

        RETURN jsonb_build_object(
            'status', 'room_left',
            'message', 'Вы вышли из комнаты'
        );
    END IF;

    SELECT id
    INTO v_round_id
    FROM Rounds
    WHERE game_id = p_game_id
    ORDER BY round_number DESC
    LIMIT 1;

    -- Раунд ещё не начался (открытая комната с двумя игроками): выходим из комнаты.
    IF v_round_id IS NULL THEN
        DELETE FROM Players
        WHERE id = v_player_id;

        RETURN jsonb_build_object(
            'status', 'room_left',
            'message', 'Вы вышли из комнаты'
        );
    END IF;

    v_round_result := get_round_result(p_game_id, v_round_id);

    -- Игра уже окончена (по очкам или сдачей): ничего не меняем, просто возвращаем итог.
    IF v_round_result ->> 'status' = 'game_finished' THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'reason', 'game_finished',
            'winner_player_id', (v_round_result ->> 'round_winner_player_id')::INT,
            'game_points', (v_round_result ->> 'game_points')::INT
        );
    END IF;

    IF EXISTS (SELECT 1 FROM Game_winner WHERE game_id = p_game_id) THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'reason', 'game_finished',
            'winner_player_id', (SELECT player_id FROM Game_winner WHERE game_id = p_game_id),
            'game_points', (v_round_result ->> 'game_points')::INT
        );
    END IF;

    -- Раунд уже завершён (победитель определён), но матч продолжается:
    -- сдаёмся — проигрываем матч, соперник — победитель. Round_winner не трогаем.
    SELECT points_to_win
    INTO v_points_to_win
    FROM Games
    WHERE id = p_game_id;

    IF v_round_result ->> 'status' = 'round_finished' THEN
        SELECT count(*)
        INTO v_game_points
        FROM Round_winner winner
        JOIN Rounds round_data ON round_data.id = winner.round_id
        WHERE round_data.game_id = p_game_id
          AND winner.player_id = v_opponent_id;

        INSERT INTO Game_winner (game_id, player_id, reason)
        VALUES (p_game_id, v_opponent_id, 'left_game')
        ON CONFLICT (game_id) DO NOTHING;

        RETURN jsonb_build_object(
            'status', 'game_finished',
            'reason', 'left_game',
            'winner_player_id', v_opponent_id,
            'loser_player_id', v_player_id,
            'game_points', v_game_points
        );
    END IF;

    -- Раунд идёт (или ничья): соперник получает победу в текущем раунде
    -- (если победитель раунда ещё не определён) и становится победителем матча.
    INSERT INTO Round_winner (round_id, player_id)
    VALUES (v_round_id, v_opponent_id)
    ON CONFLICT (round_id) DO NOTHING;

    SELECT count(*)
    INTO v_game_points
    FROM Round_winner winner
    JOIN Rounds round_data ON round_data.id = winner.round_id
    WHERE round_data.game_id = p_game_id
      AND winner.player_id = v_opponent_id;

    INSERT INTO Game_winner (game_id, player_id, reason)
    VALUES (p_game_id, v_opponent_id, 'left_game')
    ON CONFLICT (game_id) DO NOTHING;

    RETURN jsonb_build_object(
        'status', 'game_finished',
        'reason', 'left_game',
        'winner_player_id', v_opponent_id,
        'loser_player_id', v_player_id,
        'game_points', v_game_points
    );
END
$$;
