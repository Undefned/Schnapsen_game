-- Создаёт приглашение игроку p_to_login.
-- Если у p_to_login уже есть встречное непрошедшее приглашение от вызывающего,
-- текущая игра приглашающего больше не нужна: приглашённый сразу садится
-- в неё (join_game), а все приглашения между парой считаются принятыми.
-- Таблица Invitations схеме не известна, поэтому она создаётся здесь же
-- (IF NOT EXISTS) и не затрагивает существующие объекты.
-- Онлайн-статус не хранится: он вычисляется по свежести токена
-- (см. get_online_players), поэтому «офлайн» — это игрок без активной сессии
-- или с истёкшим access_token. Для офлайн-игрока приглашение не создаётся.
--
-- Параметры игры (p_move_time_limit, p_points_to_win) необязательны:
--   * переданы — приглашение запоминает их и матч (matched/accept) создаётся по ним;
--   * не переданы (NULL) — берутся параметры последней игры приглашающего,
--     а если у него игр не было — 30 секунд на ход и 2 победы.
-- При встречном приглашении (matched) параметры берутся у ПЕРВОГО приглашения.
CREATE TABLE IF NOT EXISTS schnapsen.Invitations (
    id SERIAL PRIMARY KEY,
    from_login VARCHAR(30) NOT NULL REFERENCES schnapsen.Users(login)
        ON DELETE CASCADE ON UPDATE CASCADE,
    to_login VARCHAR(30) NOT NULL REFERENCES schnapsen.Users(login)
        ON DELETE CASCADE ON UPDATE CASCADE,
    game_id INT REFERENCES schnapsen.Games(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    status VARCHAR(10) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined')),
    move_time_limit INT,
    points_to_win INT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE schnapsen.Invitations ADD COLUMN IF NOT EXISTS move_time_limit INT;
ALTER TABLE schnapsen.Invitations ADD COLUMN IF NOT EXISTS points_to_win INT;

CREATE INDEX IF NOT EXISTS invitations_to_login_pending_idx
    ON schnapsen.Invitations (to_login, status);

DROP FUNCTION IF EXISTS schnapsen.send_invitation(TEXT, TEXT);

CREATE OR REPLACE FUNCTION schnapsen.send_invitation(
    p_access_token TEXT,
    p_to_login TEXT,
    p_move_time_limit INT DEFAULT NULL,
    p_points_to_win INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_to_login VARCHAR(30);
    v_mutual_invitation RECORD;
    v_invitation_id INT;
    v_move_time_limit INT;
    v_points_to_win INT;
    v_prev_move_time_limit INT;
    v_prev_points_to_win INT;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    v_to_login := btrim(p_to_login);

    IF v_to_login IS NULL OR v_to_login = '' THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Укажите логин игрока');
    END IF;

    IF v_to_login = v_user_login THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Нельзя пригласить самого себя');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Users WHERE login = v_to_login) THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игрок не найден');
    END IF;

    -- Параметры новой игры: переданные явно -> иначе последняя игра приглашающего -> иначе 30/2.
    v_move_time_limit := p_move_time_limit;
    v_points_to_win := p_points_to_win;

    IF v_move_time_limit IS NOT NULL AND v_move_time_limit <= 0 THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Лимит времени на ход должен быть больше 0');
    END IF;

    IF v_points_to_win IS NOT NULL AND (v_points_to_win < 1 OR v_points_to_win > 7) THEN
        RETURN jsonb_build_object('error', 400, 'message', 'Побед для победы должно быть от 1 до 7');
    END IF;

    IF v_move_time_limit IS NULL OR v_points_to_win IS NULL THEN
        SELECT game.move_time_limit, game.points_to_win
        INTO v_prev_move_time_limit, v_prev_points_to_win
        FROM Games game
        JOIN Players player ON player.game_id = game.id
        WHERE player.login = v_user_login
          AND player.seat_number = 1
        ORDER BY game.id DESC
        LIMIT 1;

        v_move_time_limit := COALESCE(v_move_time_limit, v_prev_move_time_limit, 30);
        v_points_to_win := COALESCE(v_points_to_win, v_prev_points_to_win, 2);
    END IF;

    -- Встречное приглашение от p_to_login: превращаем пару в матч.
    SELECT invitation.id, invitation.game_id, invitation.move_time_limit, invitation.points_to_win
    INTO v_mutual_invitation
    FROM Invitations invitation
    WHERE invitation.from_login = v_to_login
      AND invitation.to_login = v_user_login
      AND invitation.status = 'pending'
    ORDER BY invitation.id ASC
    LIMIT 1;

    IF FOUND THEN
        UPDATE Invitations
        SET status = 'accepted'
        WHERE status = 'pending'
          AND (
              (from_login = v_user_login AND to_login = v_to_login)
              OR (from_login = v_to_login AND to_login = v_user_login)
          );

        -- join_game сам закрывает «уже в игре» (409) и «стол занят» (409),
        -- а второй игрок запускает первый раунд.
        IF v_mutual_invitation.game_id IS NOT NULL THEN
            PERFORM join_game(p_access_token, v_mutual_invitation.game_id);

            RETURN jsonb_build_object(
                'status', 'matched',
                'game_id', v_mutual_invitation.game_id,
                'points_to_win', (SELECT points_to_win FROM Games WHERE id = v_mutual_invitation.game_id),
                'move_time_limit', (SELECT move_time_limit FROM Games WHERE id = v_mutual_invitation.game_id),
                'message', 'Взаимное приглашение: игра началась'
            );
        END IF;

        -- Встречное приглашение было отправлено раньше и ещё не привязано
        -- к игре: игра создаётся на пригласившего (первое приглашение),
        -- вызывающий садится вторым. Параметры — из первого приглашения,
        -- если они там не заданы — последняя игра первого пригласившего, иначе 30/2.
        IF v_mutual_invitation.move_time_limit IS NULL OR v_mutual_invitation.points_to_win IS NULL THEN
            SELECT game.move_time_limit, game.points_to_win
            INTO v_prev_move_time_limit, v_prev_points_to_win
            FROM Games game
            JOIN Players player ON player.game_id = game.id
            WHERE player.login = v_to_login
              AND player.seat_number = 1
            ORDER BY game.id DESC
            LIMIT 1;
        END IF;

        v_move_time_limit := COALESCE(v_mutual_invitation.move_time_limit, v_prev_move_time_limit, 30);
        v_points_to_win := COALESCE(v_mutual_invitation.points_to_win, v_prev_points_to_win, 2);

        INSERT INTO Games (move_time_limit, points_to_win)
        VALUES (v_move_time_limit, v_points_to_win)
        RETURNING id INTO v_mutual_invitation.game_id;

        INSERT INTO Players (seat_number, game_id, login)
        VALUES (1, v_mutual_invitation.game_id, v_to_login);

        PERFORM join_game(p_access_token, v_mutual_invitation.game_id);

        RETURN jsonb_build_object(
            'status', 'matched',
            'game_id', v_mutual_invitation.game_id,
            'points_to_win', v_points_to_win,
            'move_time_limit', v_move_time_limit,
            'message', 'Взаимное приглашение: игра началась'
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM Tokens token
        WHERE token.login = v_to_login
          AND token.access_expires > clock_timestamp()
    ) THEN
        RETURN jsonb_build_object(
            'status', 'offline',
            'message', 'Игрок не в сети — передайте ему ссылку на игру'
        );
    END IF;

    DELETE FROM Invitations
    WHERE from_login = v_user_login
      AND to_login = v_to_login
      AND status = 'pending';

    INSERT INTO Invitations (from_login, to_login, game_id, move_time_limit, points_to_win)
    VALUES (v_user_login, v_to_login, NULL, v_move_time_limit, v_points_to_win)
    RETURNING id INTO v_invitation_id;

    RETURN jsonb_build_object(
        'status', 'pending',
        'invitation_id', v_invitation_id,
        'to_login', v_to_login,
        'move_time_limit', v_move_time_limit,
        'points_to_win', v_points_to_win,
        'message', 'Приглашение отправлено'
    );
END
$$;
