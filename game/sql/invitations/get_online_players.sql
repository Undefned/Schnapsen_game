-- Список игроков онлайн: у кого есть действующий access_token.
-- Используется для подсказки «кого можно пригласить» в лобби.
CREATE OR REPLACE FUNCTION schnapsen.get_online_players(p_access_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_players JSONB;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object('login', online.login)
            ORDER BY online.login
        ),
        '[]'::jsonb
    )
    INTO v_players
    FROM (
        SELECT DISTINCT token.login
        FROM Tokens token
        WHERE token.access_expires > clock_timestamp()
          AND token.login <> v_user_login
    ) online;

    RETURN jsonb_build_object('players', v_players);
END
$$;
