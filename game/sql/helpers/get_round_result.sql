-- Определяет состояние раунда: идёт, завершён, ничья или завершена игра.
-- Не меняет данные. Победитель раунда фиксируется в Round_winner теми
-- функциями, которые завершают раунд (play_card, declare_schnapsen,
-- resolve_turn_timeout, leave_game).
CREATE OR REPLACE FUNCTION schnapsen.get_round_result(
    p_game_id INT,
    p_round_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_round_winner_id INT;
    v_game_points INT;
    v_points_to_win INT;
    v_p1_id INT;
    v_p1_score INT;
    v_p2_id INT;
    v_p2_score INT;
    v_deck_empty BOOLEAN;
    v_someone_empty_hand BOOLEAN;
    v_latest_trick_id INT;
    v_latest_trick_card_count INT;
    v_marriage_pending BOOLEAN := FALSE;
    v_trick_in_progress BOOLEAN := FALSE;
    v_status TEXT;
BEGIN
    SELECT game.points_to_win
    INTO v_points_to_win
    FROM Games game
    WHERE game.id = p_game_id;

    IF v_points_to_win IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    SELECT round_winner.player_id
    INTO v_round_winner_id
    FROM Round_winner round_winner
    WHERE round_winner.round_id = p_round_id;

    -- Раунд уже имеет зафиксированного победителя.
    IF v_round_winner_id IS NOT NULL THEN
        SELECT count(*)
        INTO v_game_points
        FROM Round_winner round_winner
        JOIN Rounds round_data ON round_data.id = round_winner.round_id
        WHERE round_data.game_id = p_game_id
          AND round_winner.player_id = v_round_winner_id;

        v_status := CASE
            WHEN v_game_points >= v_points_to_win THEN 'game_finished'
            ELSE 'round_finished'
        END;

        RETURN jsonb_build_object(
            'status', v_status,
            'round_winner_player_id', v_round_winner_id,
            'game_points', v_game_points,
            'points_to_win', v_points_to_win,
            'next_round', CASE
                WHEN v_status = 'game_finished' THEN NULL
                ELSE 'ready'
            END
        );
    END IF;

    SELECT
        max(CASE WHEN player.seat_number = 1 THEN player.id END),
        max(CASE WHEN player.seat_number = 1 THEN player.round_score END),
        max(CASE WHEN player.seat_number = 2 THEN player.id END),
        max(CASE WHEN player.seat_number = 2 THEN player.round_score END)
    INTO v_p1_id, v_p1_score, v_p2_id, v_p2_score
    FROM Players player
    WHERE player.game_id = p_game_id;

    -- Колода пуста, если все карты игры находятся на руках или в взятках
    -- текущего раунда. Взятки прошлых раундов не учитываются.
    SELECT NOT EXISTS (
        SELECT 1
        FROM Cards card
        WHERE card.game_id = p_game_id
          AND NOT EXISTS (
              SELECT 1
              FROM Cards_in_hand hand
              WHERE hand.card_id = card.id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM Cards_in_trick trick_card
              JOIN Tricks trick ON trick.id = trick_card.trick_id
              WHERE trick_card.card_id = card.id
                AND trick.round_id = p_round_id
          )
    )
    INTO v_deck_empty;

    SELECT EXISTS (
        SELECT 1
        FROM Players player
        WHERE player.game_id = p_game_id
          AND NOT EXISTS (
              SELECT 1
              FROM Cards_in_hand hand
              WHERE hand.player_id = player.id
          )
    )
    INTO v_someone_empty_hand;

    -- Незавершённая взятка: одна карта или марьяж, ждущий ответа соперника.
    -- Пока взятка не доиграна, раунд завершать нельзя, даже если у игрока
    -- уже не осталось карт на руке.
    SELECT trick.id, count(trick_card.card_id)
    INTO v_latest_trick_id, v_latest_trick_card_count
    FROM Tricks trick
    LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
    WHERE trick.round_id = p_round_id
    GROUP BY trick.id
    ORDER BY trick.id DESC
    LIMIT 1;

    v_marriage_pending := v_latest_trick_id IS NOT NULL
        AND v_latest_trick_card_count = 2
        AND EXISTS (
            SELECT 1
            FROM Schnapsen_declarations declaration
            WHERE declaration.round_id = p_round_id
              AND declaration.point_declared IN (20, 40)
        );

    v_trick_in_progress := COALESCE(v_latest_trick_card_count = 1, FALSE)
        OR v_marriage_pending;

    IF NOT (
        v_deck_empty
        AND v_someone_empty_hand
        AND NOT v_trick_in_progress
    ) THEN
        RETURN jsonb_build_object(
            'status', 'in_progress',
            'round_winner_player_id', NULL,
            'game_points', NULL,
            'points_to_win', v_points_to_win,
            'next_round', NULL
        );
    END IF;

    IF v_p1_score IS NOT DISTINCT FROM v_p2_score THEN
        RETURN jsonb_build_object(
            'status', 'round_tied',
            'round_winner_player_id', NULL,
            'round_score_1', v_p1_score,
            'round_score_2', v_p2_score,
            'game_points', NULL,
            'points_to_win', v_points_to_win,
            'next_round', 'ready'
        );
    END IF;

    v_round_winner_id := CASE
        WHEN v_p1_score > v_p2_score THEN v_p1_id
        ELSE v_p2_id
    END;

    SELECT count(*)
    INTO v_game_points
    FROM Round_winner round_winner
    JOIN Rounds round_data ON round_data.id = round_winner.round_id
    WHERE round_data.game_id = p_game_id
      AND round_winner.player_id = v_round_winner_id;

    v_status := CASE
        WHEN v_game_points >= v_points_to_win THEN 'game_finished'
        ELSE 'round_finished'
    END;

    RETURN jsonb_build_object(
        'status', v_status,
        'round_winner_player_id', v_round_winner_id,
        'round_score_1', v_p1_score,
        'round_score_2', v_p2_score,
        'game_points', v_game_points,
        'points_to_win', v_points_to_win,
        'next_round', CASE
            WHEN v_status = 'game_finished' THEN NULL
            ELSE 'ready'
        END
    );
END
$$;
