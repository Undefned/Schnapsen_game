-- Запускает следующий раунд после завершённого или ничейного раунда.
-- Отдельного подтверждения «оба нажали» нет: клиент вызывает функцию сразу
-- после получения статуса round_finished / round_tied. Повторный вызов
-- (например, от второго клиента) безопасен: новый раунд не создаётся дважды.
CREATE OR REPLACE FUNCTION schnapsen.start_next_round(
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
    v_round_id INT;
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

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    IF v_player_id IS NULL THEN
        RETURN jsonb_build_object('error', 403, 'message', 'Вы не участник этой игры');
    END IF;

    SELECT id
    INTO v_round_id
    FROM Rounds
    WHERE game_id = p_game_id
    ORDER BY round_number DESC
    LIMIT 1;

    IF v_round_id IS NULL THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Раунд ещё не начался');
    END IF;

    v_round_result := get_round_result(p_game_id, v_round_id);

    IF v_round_result ->> 'status' = 'in_progress' THEN
        -- Скорее всего, параллельный вызов уже начал следующий раунд.
        -- Не ошибка: клиент просто перечитает состояние.
        RETURN jsonb_build_object(
            'status', 'in_progress',
            'round_id', v_round_id,
            'message', 'Раунд уже идёт'
        );
    END IF;

    IF v_round_result ->> 'status' = 'game_finished' THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'winner_player_id', (v_round_result ->> 'round_winner_player_id')::INT,
            'game_points', (v_round_result ->> 'game_points')::INT
        );
    END IF;

    RETURN start_round(p_game_id);
END
$$;
