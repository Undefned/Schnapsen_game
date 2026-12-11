-- Входящие приглашения текущего игрока. Используется лобби (поллинг).
CREATE OR REPLACE FUNCTION schnapsen.get_incoming_invitations(p_access_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
    v_invitations JSONB;
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'invitation_id', invitation.id,
                'from_login', invitation.from_login,
                'created_at', invitation.created_at
            )
            ORDER BY invitation.id DESC
        ),
        '[]'::jsonb
    )
    INTO v_invitations
    FROM Invitations invitation
    WHERE invitation.to_login = v_user_login
      AND invitation.status = 'pending';

    RETURN jsonb_build_object('invitations', v_invitations);
END
$$;
