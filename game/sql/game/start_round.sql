CREATE OR REPLACE FUNCTION schnapsen.start_round(p_game_id INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_round_id INT;
    v_latest_round_id INT;
    v_latest_round_number INT;
    v_round_number INT;
    v_first_player_id INT;
    v_second_player_id INT;
    v_round_winner_id INT;
    v_last_trick_winner_id INT;
    v_trump_suit VARCHAR(10);
    v_round_result JSONB;
BEGIN
    PERFORM 1
    FROM Games
    WHERE id = p_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    SELECT id, round_number
    INTO v_latest_round_id, v_latest_round_number
    FROM Rounds
    WHERE game_id = p_game_id
    ORDER BY round_number DESC
    LIMIT 1;

    -- Нельзя начинать новый раунд, пока не завершён текущий,
    -- и нельзя продолжать завершённую игру.
    IF v_latest_round_id IS NOT NULL THEN
        v_round_result := get_round_result(p_game_id, v_latest_round_id);

        IF v_round_result ->> 'status' = 'in_progress' THEN
            RETURN jsonb_build_object(
                'error', 409,
                'message', 'Текущий раунд ещё не завершён'
            );
        END IF;

        IF v_round_result ->> 'status' = 'game_finished' THEN
            RETURN jsonb_build_object(
                'error', 409,
                'message', 'Игра уже завершена'
            );
        END IF;
    END IF;

    SELECT id
    INTO v_first_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND seat_number = 1;

    SELECT id
    INTO v_second_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND seat_number = 2;

    IF v_first_player_id IS NULL OR v_second_player_id IS NULL THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Для начала раунда нужны два игрока'
        );
    END IF;

    IF v_latest_round_id IS NOT NULL THEN
        SELECT round_winner.player_id
        INTO v_round_winner_id
        FROM Round_winner round_winner
        WHERE round_winner.round_id = v_latest_round_id;

        IF v_round_winner_id IS NOT NULL THEN
            -- В следующем раунде первым ходит победитель предыдущего.
            v_first_player_id := v_round_winner_id;
        ELSE
            -- Ничья: переигровку начинает победитель последней взятки.
            SELECT trick.winner_id
            INTO v_last_trick_winner_id
            FROM Tricks trick
            WHERE trick.round_id = v_latest_round_id
            ORDER BY trick.id DESC
            LIMIT 1;

            IF v_last_trick_winner_id IS NOT NULL THEN
                v_first_player_id := v_last_trick_winner_id;
            END IF;
        END IF;
    END IF;

    -- Второй игрок — всегда соперник первого, а не обязательно seat 2.
    SELECT opponent.id
    INTO v_second_player_id
    FROM Players first_player
    JOIN Players opponent
      ON opponent.game_id = first_player.game_id
     AND opponent.id <> first_player.id
    WHERE first_player.id = v_first_player_id;

    v_round_number := COALESCE(v_latest_round_number, 0) + 1;
    v_trump_suit := (ARRAY['hearts', 'diamonds', 'clubs', 'spades'])[
        floor(random() * 4)::INT + 1
    ];

    UPDATE Players
    SET round_score = 0
    WHERE game_id = p_game_id;

    INSERT INTO Rounds (round_number, trump_suit, game_id)
    VALUES (v_round_number, v_trump_suit, p_game_id)
    RETURNING id INTO v_round_id;

    PERFORM deal_cards(p_game_id, v_first_player_id, v_second_player_id);

    -- Начало отсчёта времени первого хода раунда.
    INSERT INTO Moves (player_id)
    VALUES (v_first_player_id);

    RETURN jsonb_build_object(
        'round_id', v_round_id,
        'round_number', v_round_number,
        'trump_suit', v_trump_suit,
        'first_player_id', v_first_player_id
    );
END
$$;
