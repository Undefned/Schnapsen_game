-- Принимает входящее приглашение.
-- Создаёт игру с параметрами приглашающего (или берёт игру из приглашения,
-- если она уже создана) и сразу садится в неё вторым игроком.
CREATE OR REPLACE FUNCTION schnapsen.accept_invitation(
    p_access_token TEXT,
    p_invitation_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_invitation RECORD;
    v_game_id INT;
    v_move_time_limit INT;
    v_points_to_win INT;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    SELECT *
    INTO v_invitation
    FROM Invitations
    WHERE id = p_invitation_id
      AND to_login = v_user_login
      AND status = 'pending'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Приглашение не найдено или уже обработано');
    END IF;

    -- Пригласивший уже начал другую игру (новую комнату или другой матч):
    -- старое приглашение не должно создавать «призрачную» игру, в которую
    -- он не собирается заходить.
    IF EXISTS (
        SELECT 1
        FROM Players player
        JOIN Games game ON game.id = player.game_id
        WHERE player.login = v_invitation.from_login
          AND game.id IS DISTINCT FROM v_invitation.game_id
          AND NOT EXISTS (
              SELECT 1
              FROM Game_winner winner
              WHERE winner.game_id = game.id
          )
          AND NOT (
              EXISTS (
                  SELECT 1 FROM Rounds r WHERE r.game_id = game.id
              )
              AND get_round_result(
                  game.id,
                  (SELECT r.id
                   FROM Rounds r
                   WHERE r.game_id = game.id
                   ORDER BY r.round_number DESC
                   LIMIT 1)
              ) ->> 'status' = 'game_finished'
          )
    ) THEN
        UPDATE Invitations
        SET status = 'declined'
        WHERE id = v_invitation.id;

        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Игрок уже начал другую игру — приглашение отменено'
        );
    END IF;

    v_game_id := v_invitation.game_id;

    IF v_game_id IS NULL THEN
        -- Параметры игры из приглашения; если не заданы — последняя игра приглашающего; иначе 30/2.
        IF v_invitation.move_time_limit IS NULL OR v_invitation.points_to_win IS NULL THEN
            SELECT move_time_limit, points_to_win
            INTO v_move_time_limit, v_points_to_win
            FROM Games game
            JOIN Players player ON player.game_id = game.id
            WHERE player.login = v_invitation.from_login
              AND player.seat_number = 1
            ORDER BY game.id DESC
            LIMIT 1;
        END IF;

        v_move_time_limit := COALESCE(v_invitation.move_time_limit, v_move_time_limit, 30);
        v_points_to_win := COALESCE(v_invitation.points_to_win, v_points_to_win, 2);

        INSERT INTO Games (move_time_limit, points_to_win)
        VALUES (v_move_time_limit, v_points_to_win)
        RETURNING id INTO v_game_id;

        INSERT INTO Players (seat_number, game_id, login)
        VALUES (1, v_game_id, v_invitation.from_login);

        UPDATE Invitations
        SET game_id = v_game_id
        WHERE id = v_invitation.id;
    ELSE
        SELECT move_time_limit, points_to_win
        INTO v_move_time_limit, v_points_to_win
        FROM Games
        WHERE id = v_game_id;
    END IF;

    UPDATE Invitations
    SET status = 'accepted'
    WHERE status = 'pending'
      AND (
          (from_login = v_user_login AND to_login = v_invitation.from_login)
          OR (from_login = v_invitation.from_login AND to_login = v_user_login)
      );

    -- Второй игрок запускает первый раунд; join_game сам отдаёт 409,
    -- если стол уже занят или игрок уже в игре.
    PERFORM join_game(p_access_token, v_game_id);

    RETURN jsonb_build_object(
        'status', 'accepted',
        'game_id', v_game_id,
        'move_time_limit', v_move_time_limit,
        'points_to_win', v_points_to_win
    );
END
$$;
