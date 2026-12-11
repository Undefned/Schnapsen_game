CREATE OR REPLACE FUNCTION schnapsen.get_available_games(p_access_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_requesting_user VARCHAR(30);
    available_games JSONB;
BEGIN
    v_requesting_user := check_token(p_access_token);

    IF v_requesting_user IS NULL THEN
        RETURN jsonb_build_object(
            'error', 401,
            'message', 'Невалидный токен'
        );
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'game_id', game.id,
                'move_time_limit', game.move_time_limit,
                'points_to_win', game.points_to_win,
                'players', (
                    SELECT COALESCE(
                        jsonb_agg(
                            jsonb_build_object(
                                'player_id', player.id,
                                'login', player.login,
                                'seat_number', player.seat_number
                            )
                            ORDER BY player.seat_number
                        ),
                        '[]'::jsonb
                    )
                    FROM Players player
                    WHERE player.game_id = game.id
                ),
                'players_count', (
                    SELECT count(*)
                    FROM Players player
                    WHERE player.game_id = game.id
                )
            )
            ORDER BY game.id
        ),
        '[]'::jsonb
    )
    INTO available_games
    FROM Games game
    WHERE (
        SELECT count(*)
        FROM Players player
        WHERE player.game_id = game.id
    ) = 1
    -- Комната с одним игроком после выхода соперника (leave_game) — не
    -- открытая игра, в неё нельзя сесть: у неё уже есть раунд и история.
    AND NOT EXISTS (
        SELECT 1
        FROM Rounds round_data
        WHERE round_data.game_id = game.id
    );

    RETURN available_games;
END
$$;
