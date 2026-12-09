#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Полная автоигра в Schnapsen 66 через SQL-функции проекта.

Скрипт сам играет партию до game_finished (points_to_win = 2), вызывая
только публичные функции schnapsen.*, и пишет output_full_game.json в том же
формате, что и run_scenario.py: {"meta": ..., "steps": [{"query": [...], "result": [...]}]}.

Дополнительно:
  * отдельная фикстура гарантированно проверяет марьяж и шнапс;
  * отдельная партия проверяет resolve_turn_timeout;
  * отдельные комнаты проверяют leave_game (room_left и technical_win);
  * повторный start_next_round проверяется на идемпотентность.

Фикстура марьяжа руками раскладывает K и Q одной масти в руку ведущего —
это тестовая подготовка данных, а не обход игрового API.
"""

import hashlib
import json
import os
import textwrap
from datetime import datetime, timezone

import psycopg2

BASE = os.path.dirname(os.path.abspath(__file__))
OUTPUT = os.path.join(BASE, "output_full_game.json")

DB = {
    "host": os.environ.get("PGHOST", "127.0.0.1"),
    "port": int(os.environ.get("PGPORT", "55432")),
    "user": os.environ.get("PGUSER", "gameuser"),
    "password": os.environ.get("PGPASSWORD", "verybigniggapass"),
    "dbname": os.environ.get("PGDATABASE", "schnapsen_66"),
}

TRUNCATE = """
TRUNCATE TABLE
    Schnapsen_declarations,
    Round_winner,
    Cards_in_trick,
    Tricks,
    Moves,
    Cards_in_hand,
    Cards,
    Rounds,
    Players,
    Games,
    Tokens,
    Users
RESTART IDENTITY CASCADE
"""

out = []
cur = None


def sha256(rel_path):
    with open(os.path.join(BASE, rel_path), "rb") as source:
        return hashlib.sha256(source.read()).hexdigest()


def format_query(statement, width=100):
    display_lines = []
    for source_line in statement.strip().splitlines():
        source_line = source_line.strip()
        if not source_line:
            continue
        display_lines.extend(
            textwrap.wrap(
                source_line,
                width=width,
                break_long_words=False,
                break_on_hyphens=False,
                replace_whitespace=False,
                drop_whitespace=True,
            )
            or [source_line]
        )
    return display_lines


def db_exec(sql, params=None, allow_error=False, log=True):
    display = cur.mogrify(sql, params).decode("utf-8") if params else sql
    cur.execute("SAVEPOINT scenario_step")
    try:
        cur.execute(sql, params)
        rows = cur.fetchall() if cur.description else None
        cur.execute("RELEASE SAVEPOINT scenario_step")
    except Exception as exc:  # noqa: BLE001 - хотим показать текст ошибки в отчёте
        cur.execute("ROLLBACK TO SAVEPOINT scenario_step")
        cur.execute("RELEASE SAVEPOINT scenario_step")
        if log:
            out.append({"query": format_query(display), "error": str(exc)})
        if not allow_error:
            raise
        return None
    if log:
        out.append({"query": format_query(display), "result": rows})
    return rows


def one(sql, params=None, allow_error=False, log=True):
    rows = db_exec(sql, params, allow_error=allow_error, log=log)
    return rows[0][0] if rows else None


def jcall(function_name, *args, allow_error=False, log=True):
    placeholders = ", ".join(["%s"] * len(args))
    sql = "SELECT schnapsen.{}({}) AS result".format(function_name, placeholders)
    rows = db_exec(sql, list(args), allow_error=allow_error, log=log)
    result = rows[0][0] if rows else None
    if isinstance(result, dict) and "error" in result and not allow_error:
        raise RuntimeError("{} вернула ошибку: {}".format(function_name, result))
    return result


# ---------------------------------------------------------------------------
# Вспомогательные чтения для автоигры (не светим их в output, чтобы не шуметь)
# ---------------------------------------------------------------------------

def find_marriage_pair(player_id):
    rows = db_exec(
        """
        SELECT king_card.id, queen_card.id
        FROM Cards_in_hand king_hand
        JOIN Cards king_card
          ON king_card.id = king_hand.card_id
         AND king_card.rank = 'K'
        JOIN Cards_in_hand queen_hand
          ON queen_hand.player_id = king_hand.player_id
        JOIN Cards queen_card
          ON queen_card.id = queen_hand.card_id
         AND queen_card.rank = 'Q'
         AND queen_card.suit = king_card.suit
        WHERE king_hand.player_id = %s
        ORDER BY king_card.suit
        LIMIT 1
        """,
        (player_id,),
        log=False,
    )
    return (rows[0][0], rows[0][1]) if rows else None


def deck_is_empty(game_id, round_id):
    return one(
        """
        SELECT NOT EXISTS (
            SELECT 1
            FROM Cards card
            WHERE card.game_id = %s
              AND NOT EXISTS (
                  SELECT 1 FROM Cards_in_hand hand WHERE hand.card_id = card.id
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM Cards_in_trick trick_card
                  JOIN Tricks trick ON trick.id = trick_card.trick_id
                  WHERE trick_card.card_id = card.id
                    AND trick.round_id = %s
              )
        )
        """,
        (game_id, round_id),
        log=False,
    )


def hand_card_ids(player_id):
    rows = db_exec(
        "SELECT card_id FROM Cards_in_hand WHERE player_id = %s ORDER BY card_id",
        (player_id,),
        log=False,
    )
    return [row[0] for row in rows] if rows else []


def player_login(player_id):
    return one("SELECT login FROM Players WHERE id = %s", (player_id,), log=False)


# ---------------------------------------------------------------------------
# Сценарий
# ---------------------------------------------------------------------------

def main():
    global cur
    connection = psycopg2.connect(**DB)
    connection.autocommit = False
    cur = connection.cursor()

    try:
        db_exec("SET LOCAL TIME ZONE 'UTC'")
        db_exec("SET LOCAL search_path TO schnapsen, public")
        db_exec(TRUNCATE, log=False)

        # ------------------------------------------------------------------
        # Аутентификация: register / login / check_token / logout.
        # ------------------------------------------------------------------
        anna_token = jcall("register_user", "anna", "anna_password")["access_token"]
        boris_token = jcall("register_user", "boris", "boris_password")["access_token"]
        vera_token = jcall("register_user", "vera", "vera_password")["access_token"]

        jcall("register_user", "", "", allow_error=True)
        jcall("register_user", "anna", "another_password", allow_error=True)
        jcall("login_user", "anna", "wrong_password", allow_error=True)
        jcall("get_available_games", "invalid-token", allow_error=True)

        anna_token = jcall("login_user", "anna", "anna_password")["access_token"]
        boris_token = jcall("login_user", "boris", "boris_password")["access_token"]
        vera_token = jcall("login_user", "vera", "vera_password")["access_token"]

        jcall("check_token", anna_token)
        jcall("check_token", "invalid-token")
        jcall("get_available_games", anna_token)

        # ------------------------------------------------------------------
        # Создание комнаты и подключение второго игрока.
        # ------------------------------------------------------------------
        jcall("create_game", anna_token, 0, 2, allow_error=True)
        jcall("create_game", anna_token, 60, 0, allow_error=True)

        created = jcall("create_game", anna_token, 3600, 2)
        game_id = created["game_id"]
        anna_id = created["player_id"]

        jcall("get_available_games", anna_token)
        jcall("join_game", boris_token, game_id)
        jcall("join_game", boris_token, game_id, allow_error=True)
        jcall("get_available_games", anna_token)

        jcall("get_game_state", vera_token, game_id, allow_error=True)
        jcall("get_game_state", "invalid-token", game_id, allow_error=True)
        jcall("get_game_state", anna_token, 999999, allow_error=True)
        jcall("join_game", boris_token, 999999, allow_error=True)

        boris_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'boris'",
            (game_id,),
        )
        jcall("get_opponent", anna_id)

        state = jcall("get_game_state", anna_token, game_id)
        round_id = state["round_id"]
        trump_suit = state["trump_suit"]

        jcall("get_round_result", game_id, round_id)
        jcall("start_round", game_id, allow_error=True)

        cards = db_exec(
            "SELECT id FROM Cards WHERE game_id = %s ORDER BY id LIMIT 2",
            (game_id,),
        )
        jcall("calculate_trick_winner", cards[0][0], cards[1][0], trump_suit)

        # ------------------------------------------------------------------
        # Полная партия до game_finished (points_to_win = 2).
        # Марьяж объявляется только если у текущего игрока реально есть K+Q
        # одной масти и колода ещё не пуста.
        # ------------------------------------------------------------------
        idempotency_checked = False
        for _ in range(1000):
            state = jcall("get_game_state", anna_token, game_id)
            status = state["status"]

            if status == "game_finished":
                break

            if status in ("round_finished", "round_tied"):
                jcall("start_next_round", anna_token, game_id)
                if not idempotency_checked:
                    # Повторный вызов не должен создавать второй раунд:
                    # он обязан вернуть in_progress по уже стартовавшему раунду.
                    repeated = jcall(
                        "start_next_round", anna_token, game_id, allow_error=True
                    )
                    if not (
                        isinstance(repeated, dict)
                        and repeated.get("status") == "in_progress"
                    ):
                        raise RuntimeError(
                            "Повторный start_next_round не вернул "
                            "in_progress: {!r}".format(repeated)
                        )
                    idempotency_checked = True
                continue

            if status != "in_progress":
                raise RuntimeError("Неожиданный статус игры: {}".format(status))

            current_player_id = state["current_player_id"]
            current_round_id = state["round_id"]
            current_token = (
                anna_token if current_player_id == anna_id
                else boris_token if current_player_id == boris_id
                else None
            )
            if current_token is None:
                raise RuntimeError("Неизвестный текущий игрок: {}".format(current_player_id))

            # Марьяж: только в начале взятки, при наличии пары и непустой колоде.
            # Отдельной проверки «один марьяж за ход» нет: до ответа соперника
            # ход невозможен.
            if state.get("current_trick") is None:
                pair = find_marriage_pair(current_player_id)
                if pair and not deck_is_empty(game_id, current_round_id):
                    jcall(
                        "declare_marriage",
                        current_token,
                        pair[0],
                        pair[1],
                    )
                    continue

            # Шнапс: только после завершённой взятки и при 66+ очках.
            # Объявить может только победитель последней взятки (правило
            # «сразу после взятия»). Проверяется в declare_schnapsen.
            last_trick = state.get("last_completed_trick")
            scores = {
                player["player_id"]: player["round_score"]
                for player in state["players"]
            }
            if (
                state.get("current_trick") is None
                and last_trick
                and scores.get(current_player_id, 0) >= 66
            ):
                jcall("declare_schnapsen", current_token, game_id)
                continue

            if current_player_id == anna_id:
                hand = [card["card_id"] for card in state["my_cards"]]
            else:
                hand = hand_card_ids(current_player_id)

            if not hand:
                raise RuntimeError(
                    "У игрока {} нет карт, хотя раунд идёт: {}".format(
                        current_player_id, state
                    )
                )

            jcall("play_card", current_token, hand[0])
        else:
            raise RuntimeError("Партия не завершилась за 1000 шагов")

        final_state = jcall("get_game_state", anna_token, game_id)
        jcall("get_round_result", game_id, final_state["round_id"])
        jcall("start_round", game_id, allow_error=True)
        jcall("get_game_state", boris_token, game_id)

        # ------------------------------------------------------------------
        # Фикстура: гарантированно проверяем марьяж и шнапс.
        # ------------------------------------------------------------------
        fixture_game_id = jcall("create_game", vera_token, 3600, 2)["game_id"]
        jcall("join_game", boris_token, fixture_game_id)

        vera_fixture_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'vera'",
            (fixture_game_id,),
        )
        boris_fixture_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'boris'",
            (fixture_game_id,),
        )

        king_id = one(
            "SELECT id FROM Cards WHERE game_id = %s AND suit = 'hearts' AND rank = 'K'",
            (fixture_game_id,),
        )
        queen_id = one(
            "SELECT id FROM Cards WHERE game_id = %s AND suit = 'hearts' AND rank = 'Q'",
            (fixture_game_id,),
        )
        if king_id is None or queen_id is None:
            raise RuntimeError("Не нашлись K/Q червей для фикстуры марьяжа")

        # Тестовая раскладка: K и Q червей — в руку ведущего (vera), две
        # произвольные карты уходят обратно в колоду. Рука остаётся 6 карт.
        db_exec("DELETE FROM Cards_in_hand WHERE card_id IN (%s, %s)", (king_id, queen_id))
        db_exec(
            """
            DELETE FROM Cards_in_hand
            WHERE card_id IN (
                SELECT card_id
                FROM Cards_in_hand
                WHERE player_id = %s
                  AND card_id NOT IN (%s, %s)
                ORDER BY card_id
                LIMIT 2
            )
            """,
            (vera_fixture_id, king_id, queen_id),
        )
        db_exec(
            "INSERT INTO Cards_in_hand (player_id, card_id) VALUES (%s, %s), (%s, %s)",
            (vera_fixture_id, king_id, vera_fixture_id, queen_id),
        )

        jcall("declare_marriage", vera_token, king_id, queen_id)
        jcall("get_game_state", vera_token, fixture_game_id)

        # Пока соперник не ответил на марьяж, второй марьяж физически
        # невозможен: ход не передаётся. Проверяем, что за раунд в целом
        # марьяжей можно объявить больше одного (ограничение «за ход»
        # отдельно не проверяется — его обеспечивает порядок ходов).
        second_pair = find_marriage_pair(vera_fixture_id)
        if second_pair:
            # Ход принадлежит Борису: любой марьяж Веры должен быть отклонён.
            repeat_marriage = jcall(
                "declare_marriage",
                vera_token,
                second_pair[0],
                second_pair[1],
                allow_error=True,
            )
            if repeat_marriage is None:
                last = out[-1] if out else {}
                raise RuntimeError(
                    "declare_marriage вне хода упала вместо 409: {!r}".format(
                        last.get("error")
                    )
                )
            if not (isinstance(repeat_marriage, dict) and "error" in repeat_marriage):
                raise RuntimeError(
                    "Марьяж вне своего хода не был отклонён: {!r}".format(
                        repeat_marriage
                    )
                )

        boris_hand = hand_card_ids(boris_fixture_id)
        if not boris_hand:
            raise RuntimeError("У Бориса нет карт для ответа на марьяж")

        # Запоминаем руки непосредственно перед ответом Бориса. Борис сыграет
        # одну карту и доберёт одну (нетто 0), а объявивший марьяж уже
        # потратил две карты на столе и доберёт две (нетто +2).
        vera_before = len(hand_card_ids(vera_fixture_id))
        boris_before = len(hand_card_ids(boris_fixture_id))
        jcall("play_card", boris_token, boris_hand[0])

        fixture_state = jcall("get_game_state", vera_token, fixture_game_id)
        trick_winner = fixture_state["last_completed_trick"]["winner_player_id"]

        vera_hand_after = len(hand_card_ids(vera_fixture_id))
        boris_hand_after = len(hand_card_ids(boris_fixture_id))
        if vera_hand_after - vera_before != 2 or boris_hand_after - boris_before != 0:
            raise RuntimeError(
                "Неверный добор при марьяже: vera {}=>{}, boris {}=>{}"
                .format(vera_before, vera_hand_after,
                        boris_before, boris_hand_after)
            )

        # Фикстура шнапса: у победителя последней взятки ровно 66 очков.
        db_exec("UPDATE Players SET round_score = 66 WHERE id = %s", (trick_winner,))
        winner_login = player_login(trick_winner)
        winner_token = {
            "anna": anna_token,
            "boris": boris_token,
            "vera": vera_token,
        }[winner_login]
        # Шнапс объявляет победитель взятки — это текущий игрок (ходит первым).
        jcall("declare_schnapsen", winner_token, fixture_game_id)
        jcall("start_next_round", vera_token, fixture_game_id)
        jcall("get_game_state", vera_token, fixture_game_id)

        # Шнапс не победителем последней взятки отклоняется (правило: сразу
        # после взятия). Берём соперника победителя и его токен.
        schnapsen_probe_game_id = jcall("create_game", vera_token, 3600, 2)["game_id"]
        jcall("join_game", boris_token, schnapsen_probe_game_id)
        probe_vera_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'vera'",
            (schnapsen_probe_game_id,),
        )
        probe_boris_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'boris'",
            (schnapsen_probe_game_id,),
        )
        # Разыгрываем одну взятку, чтобы появилась завершённая взятка.
        probe_state = jcall("get_game_state", vera_token, schnapsen_probe_game_id)
        probe_first = probe_state["current_player_id"]
        probe_second = (
            probe_boris_id if probe_first == probe_vera_id else probe_vera_id
        )
        tokens = {probe_vera_id: vera_token, probe_boris_id: boris_token}
        jcall(
            "play_card",
            tokens[probe_first],
            hand_card_ids(probe_first)[0],
        )
        jcall(
            "play_card",
            tokens[probe_second],
            hand_card_ids(probe_second)[0],
        )
        probe_state = jcall("get_game_state", vera_token, schnapsen_probe_game_id)
        probe_winner = probe_state["last_completed_trick"]["winner_player_id"]
        probe_loser = (
            probe_boris_id if probe_winner == probe_vera_id else probe_vera_id
        )
        db_exec(
            "UPDATE Players SET round_score = 66 WHERE id = %s",
            (probe_winner,),
        )
        loser_schnapsen = jcall(
            "declare_schnapsen", tokens[probe_loser], schnapsen_probe_game_id,
            allow_error=True,
        )
        if not (isinstance(loser_schnapsen, dict) and "error" in loser_schnapsen):
            raise RuntimeError(
                "Шнапс не победителем взятки не был отклонён: {!r}".format(
                    loser_schnapsen
                )
            )

        # ------------------------------------------------------------------
        # Ничья 33:33: переигровка без игрового очка, ведущий — победитель
        # последней взятки ничейного раунда.
        # ------------------------------------------------------------------
        tie_game_id = jcall("create_game", vera_token, 3600, 2)["game_id"]
        jcall("join_game", boris_token, tie_game_id)

        vera_tie_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'vera'",
            (tie_game_id,),
        )
        boris_tie_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'boris'",
            (tie_game_id,),
        )
        tie_round_id = one(
            "SELECT id FROM Rounds WHERE game_id = %s ORDER BY round_number DESC LIMIT 1",
            (tie_game_id,),
        )
        jcall("get_round_result", tie_game_id, tie_round_id)

        # Тестовая раскладка: все 24 карты лежат в 12 взятках текущего раунда,
        # руки пусты, счёт равный. Все взятки забирает vera, поэтому последняя
        # взятка тоже за ней — она и должна начать переигровку.
        db_exec(
            "DELETE FROM Cards_in_hand WHERE player_id IN (%s, %s)",
            (vera_tie_id, boris_tie_id),
        )
        db_exec(
            "DELETE FROM Tricks WHERE round_id = %s",
            (tie_round_id,),
        )
        db_exec(
            """
            WITH cards AS (
                SELECT id, row_number() OVER (ORDER BY id) AS rn
                FROM Cards
                WHERE game_id = %s
            ),
            new_tricks AS (
                INSERT INTO Tricks (round_id, winner_id)
                SELECT %s, %s
                FROM generate_series(1, 12)
                RETURNING id
            ),
            numbered_tricks AS (
                SELECT id, row_number() OVER (ORDER BY id) AS rn
                FROM new_tricks
            )
            INSERT INTO Cards_in_trick (card_id, trick_id)
            SELECT cards.id, numbered_tricks.id
            FROM cards
            JOIN numbered_tricks
              ON ((cards.rn - 1) / 2) + 1 = numbered_tricks.rn
            """,
            (tie_game_id, tie_round_id, vera_tie_id),
        )
        db_exec(
            "UPDATE Players SET round_score = 33 WHERE game_id = %s",
            (tie_game_id,),
        )

        tied_result = jcall("get_round_result", tie_game_id, tie_round_id)
        if tied_result.get("status") != "round_tied":
            raise RuntimeError("Ожидалась ничья, получено: {!r}".format(tied_result))
        tied_game_points = one(
            "SELECT count(*) FROM Round_winner WHERE round_id = %s",
            (tie_round_id,),
        )
        if tied_game_points != 0:
            raise RuntimeError("За ничейный раунд начислено игровое очко")

        replay = jcall("start_next_round", vera_token, tie_game_id)
        if replay.get("first_player_id") != vera_tie_id:
            raise RuntimeError(
                "Переигровку начал не победитель последней взятки: {!r}".format(replay)
            )
        replay_state = jcall("get_game_state", vera_token, tie_game_id)
        if replay_state.get("round_number") != 2:
            raise RuntimeError(
                "Номер раунда после ничьей не вырос: {!r}".format(replay_state)
            )
        jcall("get_game_state", boris_token, tie_game_id)

        # ------------------------------------------------------------------
        # Тайм-аут хода: сдвигаем Moves на 61 секунду назад.
        # ------------------------------------------------------------------
        timeout_game_id = jcall("create_game", vera_token, 60, 2)["game_id"]
        jcall("join_game", boris_token, timeout_game_id)

        vera_timeout_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'vera'",
            (timeout_game_id,),
        )
        boris_timeout_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'boris'",
            (timeout_game_id,),
        )
        jcall("deal_cards", timeout_game_id, vera_timeout_id, boris_timeout_id)

        db_exec(
            """
            UPDATE Moves
            SET start_time = clock_timestamp() - INTERVAL '61 seconds'
            WHERE player_id IN (SELECT id FROM Players WHERE game_id = %s)
            """,
            (timeout_game_id,),
        )
        jcall("resolve_turn_timeout", timeout_game_id)
        jcall("resolve_turn_timeout", timeout_game_id)
        jcall("get_game_state", vera_token, timeout_game_id)

        # ------------------------------------------------------------------
        # leave_game: выход из пустой комнаты и техническая победа.
        # ------------------------------------------------------------------
        leave_room_game_id = jcall("create_game", vera_token, 60, 2)["game_id"]
        vera_room_id = one(
            "SELECT id FROM Players WHERE game_id = %s AND login = 'vera'",
            (leave_room_game_id,),
        )
        jcall("get_opponent", vera_room_id)
        jcall("leave_game", vera_token, leave_room_game_id)
        one(
            "SELECT count(*) FROM Players WHERE game_id = %s",
            (leave_room_game_id,),
        )

        leave_win_game_id = jcall("create_game", vera_token, 60, 2)["game_id"]
        jcall("join_game", boris_token, leave_win_game_id)
        jcall("leave_game", boris_token, leave_win_game_id)
        jcall("get_game_state", vera_token, leave_win_game_id)

        # ------------------------------------------------------------------
        # logout_user / generate_tokens / logout_all_devices.
        # ------------------------------------------------------------------
        jcall("logout_user", vera_token)
        jcall("check_token", vera_token)
        vera_token = jcall("login_user", "vera", "vera_password")["access_token"]
        jcall("generate_tokens", "vera")
        jcall("logout_all_devices", vera_token)
        one("SELECT count(*) FROM Tokens WHERE login = 'vera'")

        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cur.close()
        connection.close()

    source_files = ["schema.sql", "functions.sql", "scenario.sql"]
    for root, _dirs, files in os.walk(os.path.join(BASE, "sql")):
        for name in sorted(files):
            if name.endswith(".sql"):
                rel = os.path.relpath(os.path.join(root, name), BASE)
                source_files.append(rel.replace("\\", "/"))

    meta = {
        "completed_at_utc": datetime.now(timezone.utc).isoformat(),
        "steps": len(out),
        "scenario": "full_game",
        "points_to_win": 2,
        "source_sha256": {
            rel: sha256(rel) for rel in sorted(source_files)
        },
    }

    with open(OUTPUT, "w", encoding="utf-8") as target:
        json.dump(
            {"meta": meta, "steps": out},
            target,
            ensure_ascii=False,
            indent=2,
            default=str,
        )

    print("OK: {} steps -> {}".format(len(out), os.path.basename(OUTPUT)))


if __name__ == "__main__":
    main()
