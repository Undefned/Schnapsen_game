CREATE OR REPLACE FUNCTION schnapsen.declare_schnapsen(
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
    v_player_score INT;
    v_trick_id INT;
    v_trick_card_count INT;
    v_last_trick_winner_id INT;
    v_game_points INT;
    v_points_to_win INT;
    v_timeout_result JSONB;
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

    SELECT id, round_score
    INTO v_player_id, v_player_score
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    SELECT id
    INTO v_opponent_id
    FROM Players
    WHERE game_id = p_game_id
      AND id <> v_player_id
    LIMIT 1;

    SELECT round_data.id
    INTO v_round_id
    FROM Rounds round_data
    WHERE round_data.game_id = p_game_id
    ORDER BY round_data.round_number DESC
    LIMIT 1;

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    IF v_player_id IS NULL OR v_round_id IS NULL THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра или игрок не найдены');
    END IF;

    IF EXISTS (
        SELECT 1
        FROM Round_winner
        WHERE round_id = v_round_id
    ) THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Раунд уже завершён');
    END IF;

    v_timeout_result := resolve_turn_timeout(p_game_id);

    IF v_timeout_result IS NOT NULL THEN
        RETURN v_timeout_result;
    END IF;

    v_round_result := get_round_result(p_game_id, v_round_id);

    IF v_round_result ->> 'status' <> 'in_progress' THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Раунд уже завершён'
        );
    END IF;

    SELECT trick.id, count(trick_card.card_id)
    INTO v_trick_id, v_trick_card_count
    FROM Tricks trick
    LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
    WHERE trick.round_id = v_round_id
    GROUP BY trick.id
    ORDER BY trick.id DESC
    LIMIT 1;

    IF v_trick_id IS NULL OR v_trick_card_count < 2 THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Шнапс можно объявить только после завершения взятки'
        );
    END IF;

    -- Объявлять шнапс можно сразу после завершения взятки, если в уже
    -- взятых взятках набрано >= 66 очков. Наличие бонуса за марьяж не
    -- блокирует объявление: бонус входит в round_score, и это проверяется
    -- ниже по счёту игрока.

    -- Требуется, чтобы последняя взятка была завершена и именно её
    -- победитель объявляет шнапс: очки засчитываются объявившему.
    -- «С опозданием» не засчитывается: если соперник уже ответил в новой
    -- взятке (в ней 1 карта), объявление отклоняется.

    SELECT winner_id
    INTO v_last_trick_winner_id
    FROM Tricks
    WHERE id = v_trick_id;

    IF v_last_trick_winner_id <> v_player_id THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Шнапс объявляет только победитель последней взятки'
        );
    END IF;

    IF EXISTS (
        SELECT 1
        FROM Tricks trick
        LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
        WHERE trick.round_id = v_round_id
          AND trick.id > v_trick_id
        GROUP BY trick.id
        HAVING count(trick_card.card_id) > 0
    ) THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Шнапс объявлен с опозданием: соперник уже сделал ход'
        );
    END IF;

    INSERT INTO Round_winner (round_id, player_id)
    VALUES (
        v_round_id,
        CASE WHEN v_player_score >= 66 THEN v_player_id ELSE v_opponent_id END
    )
    ON CONFLICT (round_id) DO NOTHING;

    SELECT count(*)
    INTO v_game_points
    FROM Round_winner winner
    JOIN Rounds round_data ON round_data.id = winner.round_id
    WHERE round_data.game_id = p_game_id
      AND winner.player_id = CASE
          WHEN v_player_score >= 66 THEN v_player_id
          ELSE v_opponent_id
      END;

    SELECT points_to_win
    INTO v_points_to_win
    FROM Games
    WHERE id = p_game_id;

    IF v_player_score >= 66 THEN
        IF v_game_points >= v_points_to_win THEN
            RETURN jsonb_build_object(
                'status', 'game_finished',
                'schnapsen', 'honest',
                'winner_player_id', v_player_id,
                'game_points', v_game_points
            );
        END IF;

        RETURN jsonb_build_object(
            'status', 'round_finished',
            'schnapsen', 'honest',
            'winner_player_id', v_player_id,
            'game_points', v_game_points,
            'next_round', 'ready'
        );
    END IF;

    IF v_game_points >= v_points_to_win THEN
        RETURN jsonb_build_object(
            'status', 'game_finished',
            'schnapsen', 'false',
            'winner_player_id', v_opponent_id,
            'game_points', v_game_points
        );
    END IF;

    RETURN jsonb_build_object(
        'status', 'round_finished',
        'schnapsen', 'false',
        'winner_player_id', v_opponent_id,
        'game_points', v_game_points,
        'next_round', 'ready'
    );
END
$$;
