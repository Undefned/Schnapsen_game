CREATE OR REPLACE FUNCTION schnapsen.start_round(p_game_id INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_round_id INT;
    v_round_number INT;
    v_first_player_id INT;
    v_second_player_id INT;
BEGIN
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
        RETURN jsonb_build_object('error', 409, 'message', 'Для начала раунда нужны два игрока');
    END IF;

    SELECT COALESCE(max(existing_round.round_number), 0) + 1
    INTO v_round_number
    FROM Rounds existing_round
    WHERE existing_round.game_id = p_game_id;

    INSERT INTO Rounds (round_number, trump_suit, game_id)
    VALUES (v_round_number, 'hearts', p_game_id)
    RETURNING id INTO v_round_id;

    PERFORM deal_cards(p_game_id, v_first_player_id, v_second_player_id);

    -- Начало отсчёта времени первого хода раунда.
    INSERT INTO Moves (player_id)
    VALUES (v_first_player_id);

    RETURN jsonb_build_object(
        'round_id', v_round_id,
        'round_number', v_round_number,
        'trump_suit', 'hearts',
        'first_player_id', v_first_player_id
    );
END
$$;
