CREATE OR REPLACE FUNCTION schnapsen.get_game_state(
    p_access_token TEXT,
    p_game_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);              -- логин игрока, полученный из токена
    v_player_id INT;                        -- id игрока в этой партии
    v_current_round Rounds%ROWTYPE;         -- последний (текущий) раунд игры
    v_player_cards JSONB;                   -- карты на руках у игрока
    v_players_state JSONB;                  -- список всех игроков партии с их очками и счётом
    v_current_trick JSONB;                  -- незавершённая взятка (одна карта)
    v_last_completed_trick JSONB;           -- последняя завершённая взятка (две и больше карт)
    v_current_player_id INT;                -- игрок, который должен ходить следующим
    v_last_trick_id INT;
    v_last_trick_card_count INT;
    v_last_trick_winner_id INT;
    v_marriage_pending BOOLEAN := FALSE;
    v_move_started_at TIMESTAMP;
    v_timeout_result JSONB;
BEGIN
    -- проверяем токен и получаем логин
    v_user_login := check_token(p_access_token);

    -- ищем игрока в этой партии
    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    -- берём последний раунд игры (с максимальным номером)
    SELECT *
    INTO v_current_round
    FROM Rounds
    WHERE game_id = p_game_id
    ORDER BY round_number DESC
    LIMIT 1;

    -- если токен невалидный - 401
    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM Games
        WHERE id = p_game_id
    ) THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    IF v_player_id IS NULL THEN
        RETURN jsonb_build_object('error', 403, 'message', 'Вы не участник этой игры');
    END IF;

    -- если игрок или раунд не найдены - 404
    IF v_current_round.id IS NULL THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра или игрок не найдены');
    END IF;

    -- собираем карты игрока в json-массив
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'card_id', c.id,
                'rank', c.rank,
                'suit', c.suit,
                'points', rk.points
            )
            ORDER BY c.id
        ),
        '[]'::jsonb
    )
    INTO v_player_cards
    FROM Cards_in_hand h
    JOIN Cards c ON c.id = h.card_id
    JOIN Ranks rk ON rk.rank = c.rank
    WHERE h.player_id = v_player_id;

    -- собираем состояние всех игроков: счёт, число карт, сколько раундов выиграно
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'player_id', pl.id,
        'login', pl.login,
        'seat_number', pl.seat_number,
        'round_score', pl.round_score,
        'cards_count', (SELECT count(*) FROM Cards_in_hand h WHERE h.player_id = pl.id),
        'rounds_won', (SELECT count(*) FROM Round_winner rw
                       JOIN Rounds rr ON rr.id = rw.round_id
                       WHERE rr.game_id = p_game_id AND rw.player_id = pl.id)
    ) ORDER BY pl.seat_number), '[]'::jsonb)
    INTO v_players_state
    FROM Players pl WHERE pl.game_id = p_game_id;

    -- Последняя взятка и её размер нужны для определения очереди.
    SELECT trick.id, count(trick_card.card_id), trick.winner_id
    INTO v_last_trick_id, v_last_trick_card_count, v_last_trick_winner_id
    FROM Tricks trick
    LEFT JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
    WHERE trick.round_id = v_current_round.id
    GROUP BY trick.id, trick.winner_id
    ORDER BY trick.id DESC
    LIMIT 1;

    -- Две карты плюс сохранённая декларация означают марьяж,
    -- который ждёт ответ третьей картой.
    v_marriage_pending := v_last_trick_id IS NOT NULL
        AND v_last_trick_card_count = 2
        AND EXISTS (
            SELECT 1
            FROM Schnapsen_declarations declaration
            WHERE declaration.round_id = v_current_round.id
        );

    -- Незавершённая обычная взятка содержит одну карту;
    -- незавершённая взятка с марьяжем содержит две.
    SELECT jsonb_build_object(
        'trick_id', t.id,
        'is_marriage', v_marriage_pending,
        'cards', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'card_id', c.id, 'rank', c.rank, 'suit', c.suit, 'points', rk.points
        ) ORDER BY c.id) FROM Cards_in_trick ct
        JOIN Cards c ON c.id = ct.card_id
        JOIN Ranks rk ON rk.rank = c.rank
        WHERE ct.trick_id = t.id), '[]'::jsonb)
    ) INTO v_current_trick
    FROM Tricks t WHERE t.round_id = v_current_round.id
      AND (
          (SELECT count(*) FROM Cards_in_trick ct WHERE ct.trick_id = t.id) = 1
          OR (
              t.id = v_last_trick_id
              AND v_marriage_pending
          )
      )
    ORDER BY t.id DESC LIMIT 1;

    IF v_last_trick_id IS NULL THEN
        SELECT player.id
        INTO v_current_player_id
        FROM Players player
        WHERE player.game_id = p_game_id
          AND player.seat_number = 1;
    ELSIF v_last_trick_card_count = 1 OR v_marriage_pending THEN
        SELECT opponent.id
        INTO v_current_player_id
        FROM Players first_player
        JOIN Players opponent
          ON opponent.game_id = first_player.game_id
         AND opponent.id <> first_player.id
        WHERE first_player.id = v_last_trick_winner_id;
    ELSE
        v_current_player_id := v_last_trick_winner_id;
    END IF;

    SELECT move.start_time
    INTO v_move_started_at
    FROM Moves move
    JOIN Players player ON player.id = move.player_id
    WHERE player.game_id = p_game_id
    ORDER BY move.id DESC
    LIMIT 1;

    v_timeout_result := resolve_turn_timeout(p_game_id);

    IF v_timeout_result IS NOT NULL THEN
        v_current_player_id := NULL;
        SELECT round_winner.player_id
        INTO v_last_trick_winner_id
        FROM Round_winner round_winner
        WHERE round_winner.round_id = v_current_round.id;
    END IF;

    -- последняя завершённая взятка: в ней две или больше карт
    SELECT jsonb_build_object(
        'trick_id', t.id,
        'winner_player_id', t.winner_id,
        'cards', (SELECT jsonb_agg(jsonb_build_object(
            'card_id', c.id, 'rank', c.rank, 'suit', c.suit, 'points', rk.points
        ) ORDER BY c.id) FROM Cards_in_trick ct
        JOIN Cards c ON c.id = ct.card_id
        JOIN Ranks rk ON rk.rank = c.rank
        WHERE ct.trick_id = t.id)
    ) INTO v_last_completed_trick
    FROM Tricks t WHERE t.round_id = v_current_round.id
      AND (SELECT count(*) FROM Cards_in_trick ct WHERE ct.trick_id = t.id) >= 2
      AND NOT (
          t.id = v_last_trick_id
          AND v_marriage_pending
      )
    ORDER BY t.id DESC LIMIT 1;

    -- отдаём полное состояние игры клиенту
    RETURN jsonb_build_object(
        'game_id', p_game_id,
        'round_id', v_current_round.id,
        'round_number', v_current_round.round_number,
        'trump_suit', v_current_round.trump_suit,
        'move_time_limit', (SELECT move_time_limit FROM Games WHERE id = p_game_id),
        'move_started_at', v_move_started_at,
        'remaining_seconds', GREATEST(
            0,
            CEIL(
                EXTRACT(EPOCH FROM (
                    v_move_started_at
                    + (SELECT move_time_limit FROM Games WHERE id = p_game_id) * INTERVAL '1 second'
                    - clock_timestamp()
                ))
            )::INT
        ),
        'points_to_win', (SELECT points_to_win FROM Games WHERE id = p_game_id),
        'my_player_id', v_player_id,
        'current_player_id', v_current_player_id,
        'my_cards', v_player_cards,
        'my_score', (SELECT round_score FROM Players WHERE id = v_player_id),
        'players', v_players_state,
        'current_trick', v_current_trick,
        'last_completed_trick', v_last_completed_trick,
        'round_winner_player_id', (
            SELECT round_winner.player_id
            FROM Round_winner round_winner
            WHERE round_winner.round_id = v_current_round.id
        ),
        'status', CASE WHEN v_timeout_result IS NULL THEN 'in_progress' ELSE v_timeout_result ->> 'status' END,
        'end_reason', v_timeout_result ->> 'reason',
        'timed_out_player_id', (v_timeout_result ->> 'timed_out_player_id')::INT,
        'winner_player_id', COALESCE(
            (v_timeout_result ->> 'winner_player_id')::INT,
            v_last_trick_winner_id
        )
    );
END
$$;
