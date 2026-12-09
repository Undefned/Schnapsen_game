CREATE OR REPLACE FUNCTION schnapsen.declare_marriage(
    p_access_token TEXT,
    p_game_id INT,
    p_king_card_id INT,
    p_queen_card_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_player_id INT;
    v_round_id INT;
    v_trick_id INT;
    v_trump_suit VARCHAR(10);
    v_marriage_suit VARCHAR(10);
    v_bonus_points INT;
    v_card_count INT;
    v_expected_player_id INT;
    v_deck_empty BOOLEAN;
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

    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    SELECT round_data.id, round_data.trump_suit
    INTO v_round_id, v_trump_suit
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

    -- Марьяж нельзя объявлять дважды за один ход: если в текущей
    -- незавершённой взятке уже был марьяж (запись ещё не удалена),
    -- второй объявлять нельзя. В следующем ходу — можно.
    IF EXISTS (
        SELECT 1
        FROM Schnapsen_declarations declaration
        WHERE declaration.round_id = v_round_id
          AND declaration.point_declared IN (20, 40)
          AND EXISTS (
              SELECT 1
              FROM Tricks trick
              WHERE trick.round_id = v_round_id
                AND trick.id = (
                    SELECT max(latest.id)
                    FROM Tricks latest
                    WHERE latest.round_id = v_round_id
                )
                AND (SELECT count(*) FROM Cards_in_trick trick_card
                     WHERE trick_card.trick_id = trick.id) = 2
          )
    ) THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Марьяж уже объявлен в этом ходу');
    END IF;

    v_deck_empty := NOT EXISTS (
        SELECT 1
        FROM Cards card
        WHERE card.game_id = p_game_id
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

    IF v_deck_empty THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Марьяж нельзя объявить после окончания колоды');
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM Cards king_card
        JOIN Cards queen_card
            ON queen_card.game_id = king_card.game_id
           AND queen_card.suit = king_card.suit
        WHERE king_card.id = p_king_card_id
          AND queen_card.id = p_queen_card_id
          AND king_card.rank = 'K'
          AND queen_card.rank = 'Q'
          AND king_card.game_id = p_game_id
    ) THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Нужны король и дама одной масти');
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM Cards_in_hand hand
        WHERE hand.player_id = v_player_id
          AND hand.card_id = p_king_card_id
    ) OR NOT EXISTS (
        SELECT 1
        FROM Cards_in_hand hand
        WHERE hand.player_id = v_player_id
          AND hand.card_id = p_queen_card_id
    ) THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Карты должны быть на руках');
    END IF;

    IF EXISTS (
        SELECT 1
        FROM Tricks trick
        JOIN Cards_in_trick trick_card ON trick_card.trick_id = trick.id
        WHERE trick.round_id = v_round_id
        GROUP BY trick.id
        HAVING count(*) = 1
    ) THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Сначала нужно завершить текущую взятку');
    END IF;

    SELECT trick.winner_id
    INTO v_expected_player_id
    FROM Tricks trick
    WHERE trick.round_id = v_round_id
    ORDER BY trick.id DESC
    LIMIT 1;

    IF v_expected_player_id IS NULL THEN
        -- В начале раунда взяток ещё нет; ведущего берём из Moves,
        -- куда start_round записал первого игрока раунда.
        SELECT move.player_id
        INTO v_expected_player_id
        FROM Moves move
        JOIN Players player ON player.id = move.player_id
        WHERE player.game_id = p_game_id
        ORDER BY move.id DESC
        LIMIT 1;
    END IF;

    IF v_expected_player_id IS NULL THEN
        SELECT id
        INTO v_expected_player_id
        FROM Players
        WHERE game_id = p_game_id
          AND seat_number = 1;
    END IF;

    IF v_expected_player_id IS NULL OR v_player_id <> v_expected_player_id THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Сейчас не ваш ход');
    END IF;

    SELECT COALESCE(max(trick.id), 0)
    INTO v_trick_id
    FROM Tricks trick
    WHERE trick.round_id = v_round_id;

    IF v_trick_id > 0 THEN
        SELECT count(*)
        INTO v_card_count
        FROM Cards_in_trick trick_card
        WHERE trick_card.trick_id = v_trick_id;
    ELSE
        v_card_count := 0;
    END IF;

    IF v_trick_id = 0 OR v_card_count >= 2 THEN
        INSERT INTO Tricks (round_id, winner_id)
        VALUES (v_round_id, v_player_id)
        RETURNING id INTO v_trick_id;
    ELSE
        RETURN jsonb_build_object('error', 409, 'message', 'Нельзя объявить марьяж сейчас');
    END IF;

    SELECT card.suit
    INTO v_marriage_suit
    FROM Cards card
    WHERE card.id = p_king_card_id;

    v_bonus_points := CASE
        WHEN v_marriage_suit = v_trump_suit THEN 40
        ELSE 20
    END;

    INSERT INTO Schnapsen_declarations (round_id, point_declared, player_id)
    VALUES (v_round_id, v_bonus_points, v_player_id);

    INSERT INTO Moves (player_id)
    VALUES (v_player_id);

    INSERT INTO Cards_in_trick (card_id, trick_id)
    VALUES (p_king_card_id, v_trick_id),
           (p_queen_card_id, v_trick_id);

    DELETE FROM Cards_in_hand
    WHERE player_id = v_player_id
      AND card_id IN (p_king_card_id, p_queen_card_id);

    RETURN jsonb_build_object(
        'status', 'marriage_declared',
        'bonus_points', v_bonus_points,
        'trick_id', v_trick_id
    );
END
$$;
