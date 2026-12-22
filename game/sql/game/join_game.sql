CREATE OR REPLACE FUNCTION schnapsen.join_game(
    p_access_token TEXT,
    p_game_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    user_login VARCHAR(30);
    next_seat_number INT;
BEGIN
    user_login := check_token(p_access_token);

    IF user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    PERFORM 1
    FROM Games
    WHERE id = p_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    IF EXISTS (
        SELECT 1
        FROM Players
        WHERE game_id = p_game_id
          AND login = user_login
    ) THEN
        RETURN jsonb_build_object('error', 409, 'message', 'Вы уже в этой игре');
    END IF;

    SELECT COALESCE(max(seat_number), 0) + 1
    INTO next_seat_number
    FROM Players
    WHERE game_id = p_game_id;

    IF next_seat_number > 2 THEN
        RETURN jsonb_build_object('error', 409, 'message', 'В игре уже достаточно игроков');
    END IF;

    -- Игрок присоединился к другой игре — его старые исходящие
    -- приглашения (например, реванш) больше не актуальны.
    IF to_regclass('schnapsen.invitations') IS NOT NULL THEN
        UPDATE Invitations
        SET status = 'declined'
        WHERE from_login = user_login
          AND status = 'pending';
    END IF;

    INSERT INTO Players (seat_number, game_id, login)
    VALUES (next_seat_number, p_game_id, user_login);

    IF next_seat_number = 2 THEN
        RETURN start_round(p_game_id);
    END IF;

    RETURN jsonb_build_object('status', 'waiting_for_opponent');
END
$$;
