CREATE OR REPLACE FUNCTION schnapsen.resolve_turn_timeout(p_game_id INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_round_id INT;
    v_game_time_limit INT;
    v_current_player_id INT;
    v_last_actor_id INT;
    v_last_action_time TIMESTAMP;
    v_winner_player_id INT;
    v_trick_id INT;
    v_trick_card_count INT;
    v_trick_winner_id INT;
    v_game_points INT;
    v_points_to_win INT;
    v_round_result JSONB;
BEGIN
    -- Блокируем игру, чтобы тайм-аут не сработал одновременно с ходом
    -- другого игрока. Если игра уже завершена, ниже вернём NULL.
    PERFORM 1
    FROM Games
    WHERE id = p_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT round_data.id
    INTO v_round_id
    FROM Rounds round_data
    WHERE round_data.game_id = p_game_id
    ORDER BY round_data.round_number DESC
    LIMIT 1;

    IF v_round_id IS NULL THEN
        RETURN NULL;
    END IF;

    -- Если раунд уже завершён или закончился вничью, тайм-аут не применяется.
    v_round_result := get_round_result(p_game_id, v_round_id);

    IF v_round_result ->> 'status' <> 'in_progress' THEN
        RETURN NULL;
    END IF;

    SELECT game.move_time_limit
    INTO v_game_time_limit
    FROM Games game
    WHERE game.id = p_game_id;

    SELECT trick.id, count(trick_card.card_id), trick.winner_id
    INTO v_trick_id, v_trick_card_count, v_trick_winner_id
    FROM Tricks trick
    LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
    WHERE trick.round_id = v_round_id
    GROUP BY trick.id, trick.winner_id
    ORDER BY trick.id DESC
    LIMIT 1;

    IF v_trick_id IS NULL THEN
        -- В начале раунда текущий игрок — тот, для кого start_round
        -- создал запись в Moves (в следующих раундах это победитель
        -- предыдущего раунда).
        SELECT move.player_id
        INTO v_current_player_id
        FROM Moves move
        JOIN Players player ON player.id = move.player_id
        WHERE player.game_id = p_game_id
        ORDER BY move.id DESC
        LIMIT 1;

        IF v_current_player_id IS NULL THEN
            SELECT player.id
            INTO v_current_player_id
            FROM Players player
            WHERE player.game_id = p_game_id
              AND player.seat_number = 1;
        END IF;
    ELSIF v_trick_card_count = 1 OR (
        v_trick_card_count = 2 AND EXISTS (
            SELECT 1 FROM Schnapsen_declarations declaration
            WHERE declaration.round_id = v_round_id
              AND declaration.point_declared IN (20, 40)
        )
    ) THEN
        SELECT opponent.id
        INTO v_current_player_id
        FROM Players first_player
        JOIN Players opponent
          ON opponent.game_id = first_player.game_id
         AND opponent.id <> first_player.id
        WHERE first_player.id = v_trick_winner_id;
    ELSE
        v_current_player_id := v_trick_winner_id;
    END IF;

    SELECT move.player_id, move.start_time
    INTO v_last_actor_id, v_last_action_time
    FROM Moves move
    JOIN Players player ON player.id = move.player_id
    WHERE player.game_id = p_game_id
    ORDER BY move.id DESC
    LIMIT 1;

    IF v_last_action_time IS NULL
       OR clock_timestamp() < v_last_action_time + make_interval(secs => v_game_time_limit) THEN
        RETURN NULL;
    END IF;

    SELECT opponent.id
    INTO v_winner_player_id
    FROM Players timed_out_player
    JOIN Players opponent
      ON opponent.game_id = timed_out_player.game_id
     AND opponent.id <> timed_out_player.id
    WHERE timed_out_player.id = v_current_player_id;

    IF v_winner_player_id IS NULL THEN
        RETURN NULL;
    END IF;

    INSERT INTO Round_winner (round_id, player_id)
    VALUES (v_round_id, v_winner_player_id)
    ON CONFLICT (round_id) DO NOTHING;

    SELECT count(*)
    INTO v_game_points
    FROM Round_winner winner
    JOIN Rounds round_data ON round_data.id = winner.round_id
    WHERE round_data.game_id = p_game_id
      AND winner.player_id = v_winner_player_id;

    SELECT game.points_to_win
    INTO v_points_to_win
    FROM Games game
    WHERE game.id = p_game_id;

    RETURN jsonb_build_object(
        'status', CASE
            WHEN v_game_points >= v_points_to_win THEN 'game_finished'
            ELSE 'round_finished'
        END,
        'reason', 'move_timeout',
        'timed_out_player_id', v_current_player_id,
        'winner_player_id', v_winner_player_id,
        'game_points', v_game_points,
        'next_round', CASE
            WHEN v_game_points >= v_points_to_win THEN NULL
            ELSE 'ready'
        END
    );
END
$$;
