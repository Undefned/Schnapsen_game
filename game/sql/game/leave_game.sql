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
        RETURN jsonb_build_object('error', 404, 'message', 'Игрок не найден в игре');
    END IF;

    SELECT id
    INTO v_opponent_id
    FROM Players
    WHERE game_id = p_game_id
      AND id <> v_player_id
    LIMIT 1;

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

    IF v_round_id IS NULL THEN
        DELETE FROM Players
        WHERE id = v_player_id;

        RETURN jsonb_build_object(
            'status', 'room_left',
            'message', 'Вы вышли из комнаты'
        );
    END IF;

    v_round_result := get_round_result(p_game_id, v_round_id);

    -- Игра уже завершена: выход не меняет её результат.
    IF v_round_result ->> 'status' = 'game_finished' THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'reason', 'game_finished',
            'winner_player_id', (v_round_result ->> 'round_winner_player_id')::INT,
            'game_points', (v_round_result ->> 'game_points')::INT
        );
    END IF;

    -- Раунд уже завершён: выход не должен переписывать его победителя.
    IF v_round_result ->> 'status' = 'round_finished' THEN
        RETURN jsonb_build_object(
            'status', 'round_finished',
            'reason', 'left_after_round',
            'winner_player_id', (v_round_result ->> 'round_winner_player_id')::INT,
            'game_points', (v_round_result ->> 'game_points')::INT,
            'next_round', 'ready'
        );
    END IF;

    -- Раунд идёт или завершился вничью: оставшийся игрок получает
    -- техническую победу в раунде.
    INSERT INTO Round_winner (round_id, player_id)
    VALUES (v_round_id, v_opponent_id)
    ON CONFLICT (round_id) DO NOTHING;

    SELECT count(*)
    INTO v_game_points
    FROM Round_winner winner
    JOIN Rounds round_data ON round_data.id = winner.round_id
    WHERE round_data.game_id = p_game_id
      AND winner.player_id = v_opponent_id;

    SELECT points_to_win
    INTO v_points_to_win
    FROM Games
    WHERE id = p_game_id;

    IF v_game_points >= v_points_to_win THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'reason', 'technical_win',
            'winner_player_id', v_opponent_id,
            'game_points', v_game_points
        );
    END IF;

    RETURN jsonb_build_object(
        'status', 'round_finished',
        'reason', 'technical_win',
        'winner_player_id', v_opponent_id,
        'game_points', v_game_points,
        'next_round', 'ready'
    );
END
$$;
