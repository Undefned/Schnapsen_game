CREATE OR REPLACE FUNCTION schnapsen.refresh_tokens(p_refresh_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, schnapsen, pg_temp AS $$
DECLARE
    v_id INTEGER;
    v_access_token TEXT := encode(gen_random_bytes(32), 'hex');
    v_refresh_token TEXT := encode(gen_random_bytes(32), 'hex');
    v_access_ttl INTERVAL := COALESCE(NULLIF(current_setting('schnapsen.access_token_ttl', true), '')::INTERVAL, INTERVAL '7 days');
    v_refresh_ttl INTERVAL := COALESCE(NULLIF(current_setting('schnapsen.refresh_token_ttl', true), '')::INTERVAL, INTERVAL '30 days');
    v_access_expires TIMESTAMP := (clock_timestamp() AT TIME ZONE 'UTC') + v_access_ttl;
    v_refresh_expires TIMESTAMP := (clock_timestamp() AT TIME ZONE 'UTC') + v_refresh_ttl;
BEGIN
    SELECT id
    INTO v_id
    FROM Tokens
    WHERE refresh_token = p_refresh_token
      AND refresh_expires > (clock_timestamp() AT TIME ZONE 'UTC')
    FOR UPDATE;

    IF v_id IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный или истёкший refresh_token');
    END IF;

    UPDATE Tokens
    SET access_token = v_access_token,
        refresh_token = v_refresh_token,
        access_expires = v_access_expires,
        refresh_expires = v_refresh_expires
    WHERE id = v_id;

    RETURN jsonb_build_object(
        'access_token', v_access_token,
        'refresh_token', v_refresh_token,
        'access_expires', v_access_expires,
        'refresh_expires', v_refresh_expires
    );
END
$$;
