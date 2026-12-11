-- Удаляет игрока из списка участников игры, если он остался один.
-- Нужно лобби: «Выйти из игры» на экране ожидания должен освобождать
-- открытую комнату, а не оставлять её призраком в списке открытых игр.
CREATE OR REPLACE FUNCTION schnapsen.cancel_game(
    p_access_token TEXT,
    p_game_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_player_id INT;
    v_players_count INT;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    PERFORM 1
    FROM Games
    WHERE id = p_game_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Игра не найдена');
    END IF;

    SELECT id
    INTO v_player_id
    FROM Players
    WHERE game_id = p_game_id
      AND login = v_user_login;

    IF v_player_id IS NULL THEN
        RETURN jsonb_build_object('error', 403, 'message', 'Вы не участник этой игры');
    END IF;

    SELECT count(*)
    INTO v_players_count
    FROM Players
    WHERE game_id = p_game_id;

    -- Игра уже началась: выйти можно только через leave_game,
    -- иначе соперник останется без результата раунда.
    IF v_players_count > 1 THEN
        RETURN jsonb_build_object(
            'error', 409,
            'message', 'Игра уже началась — используйте выход из игры'
        );
    END IF;

    DELETE FROM Players
    WHERE id = v_player_id;

    DELETE FROM Invitations
    WHERE game_id = p_game_id
      AND status = 'pending';

    RETURN jsonb_build_object(
        'status', 'cancelled',
        'game_id', p_game_id,
        'message', 'Комната закрыта'
    );
END
$$;
