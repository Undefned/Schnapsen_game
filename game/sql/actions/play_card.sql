CREATE OR REPLACE FUNCTION schnapsen.play_card(
    p_access_token TEXT,
    p_card_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_player_id INT;
    v_game_id INT;
    v_round_id INT;
    v_trick_id INT;
    v_first_player_id INT;
    v_expected_player_id INT;
    v_first_card_id INT;
    v_second_card_id INT;
    v_card_count INT;
    v_trick_points INT;
    v_winner_player_id INT;
    v_marriage_suit VARCHAR(10);
    v_marriage_player_id INT;
    v_marriage_bonus INT;
    v_is_marriage BOOLEAN := FALSE;
    v_start_new_trick BOOLEAN := FALSE;
    v_deck_empty BOOLEAN;
    v_round_winner_id INT;
    v_game_points INT;
    v_points_to_win INT;
    v_winner_draw_count INT;
    v_loser_draw_count INT;
    v_draw_index INT;
    v_timeout_result JSONB;
    v_round_result JSONB;
    v_p1_id INT;
    v_p2_id INT;
    v_p1_score INT;
    v_p2_score INT;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    -- Игра и игрок определяются по карте и токену: p_game_id больше не нужен.
    SELECT card.game_id, hand.player_id
    INTO v_game_id, v_player_id
    FROM Cards card
    JOIN Cards_in_hand hand ON hand.card_id = card.id
    JOIN Players player ON player.id = hand.player_id
    WHERE card.id = p_card_id
      AND player.login = v_user_login;

    IF v_game_id IS NULL THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Этой карты нет на руке игрока');
    END IF;

    PERFORM 1
    FROM Games
    WHERE id = v_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    SELECT id
    INTO v_round_id
    FROM Rounds
    WHERE game_id = v_game_id
    ORDER BY round_number DESC
    LIMIT 1;

    IF v_round_id IS NULL THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра или игрок не найдены');
    END IF;

    v_timeout_result := resolve_turn_timeout(v_game_id);

    IF v_timeout_result IS NOT NULL THEN
        RETURN v_timeout_result;
    END IF;

    v_round_result := get_round_result(v_game_id, v_round_id);

    IF v_round_result ->> 'status' <> 'in_progress' THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', CASE
                WHEN v_round_result ->> 'status' = 'round_tied'
                    THEN 'Раунд завершился вничью'
                ELSE 'Раунд уже завершён'
            END
        );
    END IF;

    SELECT trick.id, count(cards_in_trick.card_id), trick.winner_id
    INTO v_trick_id, v_card_count, v_first_player_id
    FROM Tricks trick
    LEFT JOIN Cards_in_trick cards_in_trick
        ON cards_in_trick.trick_id = trick.id
    WHERE trick.round_id = v_round_id
    GROUP BY trick.id, trick.winner_id
    ORDER BY trick.id DESC
    LIMIT 1;

    -- Проверяем, начинается ли новая взятка. Новую взятку создаём только
    -- после проверки очереди и карты, чтобы отклонённый ход не оставлял
    -- в истории пустую взятку.
    v_start_new_trick := v_trick_id IS NULL OR v_card_count >= 2;

    -- Взятка с марьяжем: объявивший сразу кладёт две карты (K и Q), затем
    -- соперник отвечает третьей. Поэтому марьяж «висит» при 2 картах
    -- (ответа ещё нет) или при 3 (ответ пришёл, взятка доигрывается).
    IF v_trick_id IS NOT NULL AND v_card_count >= 2 THEN
        SELECT declaration.player_id, declaration.point_declared
        INTO v_marriage_player_id, v_marriage_bonus
        FROM Schnapsen_declarations declaration
        WHERE declaration.round_id = v_round_id
          AND declaration.point_declared IN (20, 40);

        v_is_marriage := v_marriage_player_id IS NOT NULL;

        IF v_is_marriage THEN
            -- Взятка с марьяжем не открывает новую: она доигрывается
            -- ответом соперника (при 2 картах ответа ещё нет).
            v_start_new_trick := FALSE;

            SELECT card.suit
            INTO v_marriage_suit
            FROM Cards_in_trick trick_card
            JOIN Cards card ON card.id = trick_card.card_id
            WHERE trick_card.trick_id = v_trick_id
              AND card.rank = 'K';
        END IF;
    END IF;

    IF v_start_new_trick THEN
        v_card_count := 0;

        -- Если взяток в текущем раунде ещё нет, первым ходит игрок,
        -- для которого start_round создал запись в Moves. Это может быть
        -- не seat 1: в следующих раундах первым ходит победитель
        -- предыдущего раунда.
        IF v_first_player_id IS NULL THEN
            SELECT move.player_id
            INTO v_first_player_id
            FROM Moves move
            JOIN Players player ON player.id = move.player_id
            WHERE player.game_id = v_game_id
            ORDER BY move.id DESC
            LIMIT 1;
        END IF;

        IF v_first_player_id IS NULL THEN
            SELECT id
            INTO v_first_player_id
            FROM Players
            WHERE game_id = v_game_id
              AND seat_number = 1;
        END IF;
    END IF;

    IF v_card_count = 0 THEN
        v_expected_player_id := v_first_player_id;
    ELSE
        SELECT p2.id
        INTO v_expected_player_id
        FROM Players p1
        JOIN Players p2
            ON p2.game_id = p1.game_id
           AND p2.id <> p1.id
        WHERE p1.id = v_first_player_id;
    END IF;

    IF v_expected_player_id IS NULL OR v_player_id <> v_expected_player_id THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Сейчас не ваш ход');
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM Cards_in_hand card_in_hand
        JOIN Cards card ON card.id = card_in_hand.card_id
        WHERE card_in_hand.player_id = v_player_id
          AND card.id = p_card_id
          AND card.game_id = v_game_id
    ) THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Этой карты нет на руке игрока');
    END IF;

    IF v_start_new_trick THEN
        INSERT INTO Tricks (round_id, winner_id)
        VALUES (v_round_id, v_first_player_id)
        RETURNING id INTO v_trick_id;
    END IF;

    IF v_card_count = 0 THEN
        INSERT INTO Moves (player_id)
        VALUES (v_player_id);

        INSERT INTO Cards_in_trick (card_id, trick_id)
        VALUES (p_card_id, v_trick_id);

        DELETE FROM Cards_in_hand
        WHERE Cards_in_hand.player_id = v_player_id
          AND Cards_in_hand.card_id = p_card_id;

        RETURN jsonb_build_object(
            'status', 'waiting_for_opponent',
            'card_played', p_card_id
        );
    END IF;

    IF NOT v_is_marriage THEN
        -- Первая карта — та, что уже лежит в взятке.
        -- Второй картой считается текущий ход p_card_id.
        SELECT trick_card.card_id
        INTO v_first_card_id
        FROM Cards_in_trick trick_card
        WHERE trick_card.trick_id = v_trick_id
          AND trick_card.card_id <> p_card_id
        LIMIT 1;
    END IF;

    INSERT INTO Moves (player_id)
    VALUES (v_player_id);

    INSERT INTO Cards_in_trick (card_id, trick_id)
    VALUES (p_card_id, v_trick_id);

    DELETE FROM Cards_in_hand
    WHERE Cards_in_hand.player_id = v_player_id
      AND Cards_in_hand.card_id = p_card_id;

    v_second_card_id := p_card_id;

    IF v_is_marriage THEN
        -- Соперник побил марьяж, если положил старшую карту: козырь, когда
        -- марьяж козырный, или карту той же масти, когда марьяж некозырный.
        -- В обоих случаях нужна карта выше короля (10 или туз).
        SELECT CASE
            WHEN response_card.suit = current_round.trump_suit
                 AND v_marriage_suit <> current_round.trump_suit
                THEN v_player_id
            WHEN ((response_card.suit = current_round.trump_suit
                   AND v_marriage_suit = current_round.trump_suit)
               OR (response_card.suit = v_marriage_suit
                   AND v_marriage_suit <> current_round.trump_suit))
              AND response_rank.points > 4
                THEN v_player_id --?? объединить со 2 веткой, поскольку они выполняют одно и тоже (выполнено)
            ELSE v_first_player_id
        END
        INTO v_winner_player_id
        FROM Cards response_card
        JOIN Ranks response_rank ON response_rank.rank = response_card.rank
        CROSS JOIN Rounds current_round
        WHERE response_card.id = p_card_id
          AND current_round.id = v_round_id;
    ELSE
        SELECT CASE
            WHEN calculate_trick_winner(
                v_first_card_id,
                v_second_card_id,
                current_round.trump_suit
            ) = v_first_card_id THEN v_first_player_id
            ELSE v_player_id
        END
        INTO v_winner_player_id
        FROM Rounds current_round
        WHERE current_round.id = v_round_id;
    END IF;

    SELECT COALESCE(sum(rank.points), 0)
    INTO v_trick_points
    FROM Cards_in_trick cards_in_trick
    JOIN Cards card ON card.id = cards_in_trick.card_id
    JOIN Ranks rank ON rank.rank = card.rank
    WHERE cards_in_trick.trick_id = v_trick_id;

    UPDATE Tricks
    SET winner_id = v_winner_player_id
    WHERE id = v_trick_id;

    UPDATE Players
    SET round_score = round_score + v_trick_points
    WHERE id = v_winner_player_id;

    IF v_is_marriage THEN
        UPDATE Players
        SET round_score = round_score + v_marriage_bonus
        WHERE id = v_marriage_player_id;
    END IF;

    IF v_is_marriage THEN
        UPDATE Rounds
        SET trump_suit = v_marriage_suit
        WHERE id = v_round_id;

        DELETE FROM Schnapsen_declarations
        WHERE round_id = v_round_id
          AND point_declared IN (20, 40);
    END IF;

    v_deck_empty := NOT EXISTS (
        SELECT 1
        FROM Cards card
        WHERE card.game_id = v_game_id
          AND NOT EXISTS (
              SELECT 1 FROM Cards_in_hand hand WHERE hand.card_id = card.id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM Cards_in_trick trick_card
              JOIN Tricks trick ON trick.id = trick_card.trick_id
              WHERE trick_card.card_id = card.id
                AND trick.round_id = v_round_id
          )
    );

    IF NOT v_deck_empty THEN
        -- При марьяже объявивший потратил две карты, поэтому он добирает
        -- на одну карту больше (2 вместо 1), независимо от того, кто взял
        -- взятку. Соперник всегда добирает одну карту.
        IF v_is_marriage THEN
            v_winner_draw_count := CASE
                WHEN v_marriage_player_id = v_winner_player_id THEN 2
                ELSE 1
            END;
            v_loser_draw_count := CASE
                WHEN v_marriage_player_id = v_winner_player_id THEN 1
                ELSE 2
            END;
        ELSE
            v_winner_draw_count := 1;
            v_loser_draw_count := 1;
        END IF;

        FOR v_draw_index IN 1..v_winner_draw_count LOOP
            INSERT INTO Cards_in_hand (player_id, card_id)
            SELECT v_winner_player_id, card.id
            FROM Cards card
            WHERE card.game_id = v_game_id
              AND NOT EXISTS (
                  SELECT 1 FROM Cards_in_hand hand WHERE hand.card_id = card.id
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM Cards_in_trick trick_card
                  JOIN Tricks trick ON trick.id = trick_card.trick_id
                  WHERE trick_card.card_id = card.id
                    AND trick.round_id = v_round_id
              )
            ORDER BY random()
            LIMIT 1;
        END LOOP;

        FOR v_draw_index IN 1..v_loser_draw_count LOOP
            INSERT INTO Cards_in_hand (player_id, card_id)
            SELECT
                CASE
                    WHEN v_winner_player_id = v_first_player_id THEN v_player_id
                    ELSE v_first_player_id
                END,
                card.id
            FROM Cards card
            WHERE card.game_id = v_game_id
              AND NOT EXISTS (
                  SELECT 1 FROM Cards_in_hand hand WHERE hand.card_id = card.id
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM Cards_in_trick trick_card
                  JOIN Tricks trick ON trick.id = trick_card.trick_id
                  WHERE trick_card.card_id = card.id
                    AND trick.round_id = v_round_id
              )
            ORDER BY random()
            LIMIT 1;
        END LOOP;
    END IF;

    v_deck_empty := NOT EXISTS (
        SELECT 1
        FROM Cards card
        WHERE card.game_id = v_game_id
          AND NOT EXISTS (
              SELECT 1 FROM Cards_in_hand hand WHERE hand.card_id = card.id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM Cards_in_trick trick_card
              JOIN Tricks trick ON trick.id = trick_card.trick_id
              WHERE trick_card.card_id = card.id
                AND trick.round_id = v_round_id
          )
    );

    IF v_deck_empty AND EXISTS (
        SELECT 1
        FROM Players player
        WHERE player.game_id = v_game_id
          AND NOT EXISTS (
              SELECT 1 FROM Cards_in_hand hand WHERE hand.player_id = player.id
          )
    ) THEN
        SELECT
            max(CASE WHEN player.seat_number = 1 THEN player.id END),
            max(CASE WHEN player.seat_number = 1 THEN player.round_score END),
            max(CASE WHEN player.seat_number = 2 THEN player.id END),
            max(CASE WHEN player.seat_number = 2 THEN player.round_score END)
        INTO v_p1_id, v_p1_score, v_p2_id, v_p2_score
        FROM Players player
        WHERE player.game_id = v_game_id;

        IF v_p1_score IS NOT DISTINCT FROM v_p2_score THEN
            RETURN jsonb_build_object(
                'status', 'round_tied',
                'round_score_1', v_p1_score,
                'round_score_2', v_p2_score,
                'next_round', 'ready'
            );
        END IF;

        v_round_winner_id := CASE
            WHEN v_p1_score > v_p2_score THEN v_p1_id
            ELSE v_p2_id
        END;

        INSERT INTO Round_winner (round_id, player_id)
        VALUES (v_round_id, v_round_winner_id)
        ON CONFLICT (round_id) DO NOTHING;

        SELECT count(*)
        INTO v_game_points
        FROM Round_winner winner
        JOIN Rounds round_data ON round_data.id = winner.round_id
        WHERE round_data.game_id = v_game_id
          AND winner.player_id = v_round_winner_id;

        SELECT points_to_win
        INTO v_points_to_win
        FROM Games
        WHERE id = v_game_id;

        IF v_game_points >= v_points_to_win THEN
            RETURN jsonb_build_object(
                'status', 'game_finished',
                'winner_player_id', v_round_winner_id,
                'game_points', v_game_points
            );
        END IF;

        RETURN jsonb_build_object(
            'status', 'round_finished',
            'winner_player_id', v_round_winner_id,
            'game_points', v_game_points,
            'next_round', 'ready'
        );
    END IF;

    RETURN jsonb_build_object(
        'status', 'trick_completed',
        'winner_player_id', v_winner_player_id,
        'points', v_trick_points
    );
END
$$;
