-- Отклоняет входящее приглашение.
CREATE OR REPLACE FUNCTION schnapsen.decline_invitation(
    p_access_token TEXT,
    p_invitation_id INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
DECLARE
    v_user_login VARCHAR(30);
BEGIN
    v_user_login := check_token(p_access_token);

    IF v_user_login IS NULL THEN
        RETURN jsonb_build_object('error', 401, 'message', 'Невалидный токен');
    END IF;

    UPDATE Invitations
    SET status = 'declined'
    WHERE id = p_invitation_id
      AND to_login = v_user_login
      AND status = 'pending';

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 404, 'message', 'Приглашение не найдено или уже обработано');
    END IF;

    RETURN jsonb_build_object('status', 'declined', 'invitation_id', p_invitation_id);
END
$$;
