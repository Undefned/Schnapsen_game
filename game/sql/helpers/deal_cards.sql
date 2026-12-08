CREATE OR REPLACE FUNCTION schnapsen.deal_cards(
    p_game_id INT,
    p_player1 INT,
    p_player2 INT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, schnapsen, pg_temp AS $$
BEGIN
    INSERT INTO Ranks(rank, points) VALUES
        ('9', 0), ('J', 2), ('Q', 3), ('K', 4), ('10', 10), ('A', 11)
    ON CONFLICT (rank) DO NOTHING;

    INSERT INTO Cards (suit, rank, game_id)
    SELECT s.suit, r.rank, p_game_id
    FROM unnest(ARRAY['spades', 'hearts', 'diamonds', 'clubs']) s(suit)
    CROSS JOIN Ranks r
    ON CONFLICT (game_id, suit, rank) DO NOTHING;

    -- Новая раздача всегда начинается с чистых рук.
    DELETE FROM Cards_in_hand
    WHERE player_id IN (p_player1, p_player2);

    -- 12 случайных карт: по 6 первому и второму игроку.
    WITH shuffled AS (
        SELECT card.id
        FROM Cards card
        WHERE card.game_id = p_game_id
        ORDER BY random()
        LIMIT 12
    ), numbered AS (
        SELECT id, row_number() OVER (ORDER BY random()) AS position
        FROM shuffled
    )
    INSERT INTO Cards_in_hand (player_id, card_id)
    SELECT
        CASE
            WHEN numbered.position <= 6 THEN p_player1
            ELSE p_player2
        END,
        numbered.id
    FROM numbered;
END
$$;
