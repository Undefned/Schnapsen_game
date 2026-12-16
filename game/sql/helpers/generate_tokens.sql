CREATE OR REPLACE FUNCTION schnapsen.generate_tokens(p_login VARCHAR(30))
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, schnapsen, pg_temp AS $$
DECLARE
    access_token TEXT := encode(gen_random_bytes(32), 'hex');
    refresh_token TEXT := encode(gen_random_bytes(32), 'hex');
    v_access_ttl INTERVAL := COALESCE(NULLIF(current_setting('schnapsen.access_token_ttl', true), '')::INTERVAL, INTERVAL '7 days');
    v_refresh_ttl INTERVAL := COALESCE(NULLIF(current_setting('schnapsen.refresh_token_ttl', true), '')::INTERVAL, INTERVAL '30 days');
    access_expires_at TIMESTAMP := (clock_timestamp() AT TIME ZONE 'UTC') + v_access_ttl;
    refresh_expires_at TIMESTAMP := (clock_timestamp() AT TIME ZONE 'UTC') + v_refresh_ttl;
BEGIN
    INSERT INTO Tokens (login, access_token, refresh_token, access_expires, refresh_expires)
    VALUES (p_login, access_token, refresh_token, access_expires_at, refresh_expires_at);

    RETURN jsonb_build_object(
        'access_token', access_token,
        'refresh_token', refresh_token,
        'access_expires', access_expires_at,
        'refresh_expires', refresh_expires_at
    );
END
$$;
