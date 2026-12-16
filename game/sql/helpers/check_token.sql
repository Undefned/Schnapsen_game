-- Проверка access_token.
-- ВАЖНО: access_expires/refresh_expires в таблице Tokens хранятся как TIMESTAMP без таймзоны в UTC.
-- Поэтому сравниваем с (clock_timestamp() AT TIME ZONE 'UTC'), а не с clock_timestamp()
-- (иначе на сервере с таймзоной, отличной от UTC, токен "живёт" неправильное время).
CREATE OR REPLACE FUNCTION schnapsen.check_token(p_access_token TEXT)
RETURNS VARCHAR(30)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp
SET timezone = 'UTC'
AS $$
DECLARE
    token_login VARCHAR(30);
BEGIN
    IF p_access_token IS NULL OR btrim(p_access_token) = '' THEN
        RETURN NULL;
    END IF;

    SELECT login
    INTO token_login
    FROM Tokens
    WHERE access_token = p_access_token
      AND access_expires > (clock_timestamp() AT TIME ZONE 'UTC');

    RETURN token_login;
END;
$$;
