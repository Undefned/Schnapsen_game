CREATE OR REPLACE FUNCTION schnapsen.get_opponent(p_player_id INT)
RETURNS INT
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen AS $$
    SELECT id
    FROM Players
    WHERE game_id = (SELECT game_id FROM Players WHERE id = p_player_id)
    AND id <> p_player_id
    LIMIT 1;
$$;
