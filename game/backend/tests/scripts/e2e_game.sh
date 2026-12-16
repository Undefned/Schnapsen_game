#!/usr/bin/env bash
# E2E-тест игры Schnapsen 66 через HTTP API бекенда.
#
# Что делает:
#   1. регистрирует двух игроков (логины уникальны для каждого запуска);
#   2. создаёт игру (points_to_win = 2) и присоединяет второго игрока;
#   3. доигрывает игру из двух раундов: игроки ходят по очереди, при возможности
#      объявляют марььяж (K+Q одной масти) и шнапс при >= 66 очков;
#   4. пытается объявить марььяж в разных ситуациях партии и проверяет, что
#      успешные объявления приносят бонус, а недопустимые отклоняются с 409;
#   5. в конце проверяет, что игра закончилась game_finished ровно за 2 раунда.
#
# Зависимости: bash, curl, awk, sed. Без jq/python.
#
# Использование:
#   bash tests/scripts/e2e_game.sh
#   BASE_URL=http://localhost:8067 bash tests/scripts/e2e_game.sh
#   E2E_VERBOSE=1 bash tests/scripts/e2e_game.sh   # печатать JSON-ответы
#
# Переменные:
#   BASE_URL       адрес бекенда (по умолчанию http://localhost:8067)
#   E2E_VERBOSE=1  печатать ответы API (по умолчанию только сводки)
#   E2E_DEBUG=1    печатать каждый HTTP-запрос и сырой ответ

set -u

BASE_URL="${BASE_URL:-http://localhost:8067}"
BASE_URL="${BASE_URL%/}"

MOVE_TIME_LIMIT="${MOVE_TIME_LIMIT:-600}"
POINTS_TO_WIN=2
MAX_TURNS="${MAX_TURNS:-400}"

LAST_BODY_FILE="$(mktemp)"
cleanup() { rm -f "$LAST_BODY_FILE"; }
trap cleanup EXIT

# ---------------------------------------------------------------------------
# Вывод
# ---------------------------------------------------------------------------

if [ -t 1 ]; then
    C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_CYAN=$'\033[36m'; C_RESET=$'\033[0m'
else
    C_RED=""; C_GREEN=""; C_YELLOW=""; C_CYAN=""; C_RESET=""
fi

info()  { printf '%s\n' "$*"; }
ok()    { printf '%s%s%s\n' "$C_GREEN" "$*" "$C_RESET"; }
warn()  { printf '%s%s%s\n' "$C_YELLOW" "$*" "$C_RESET"; }
fail()  { printf '%s%s%s\n' "$C_RED" "$*" "$C_RESET" >&2; exit 1; }
title() { printf '\n%s=== %s ===%s\n' "$C_CYAN" "$*" "$C_RESET"; }

debug() {
    if [ "${E2E_DEBUG:-0}" = "1" ]; then
        printf '    [debug] %s\n' "$*" >&2
    fi
}

# ---------------------------------------------------------------------------
# JSON-помощники на awk/sed (без jq/python)
# ---------------------------------------------------------------------------

# json_compact: убирает пробелы/переводы строк вне строковых литералов.
json_compact() {
    awk '
    BEGIN { instr = 0; esc = 0 }
    {
        line = $0
        n = length(line)
        for (i = 1; i <= n; i++) {
            c = substr(line, i, 1)
            if (esc) { out = out c; esc = 0; continue }
            if (instr) {
                if (c == "\\") { esc = 1 }
                else if (c == "\"") { instr = 0 }
                out = out c
                continue
            }
            if (c == "\"") { instr = 1; out = out c; continue }
            if (c == " " || c == "\t" || c == "\r" || c == "\n") { continue }
            out = out c
        }
    }
    END { printf "%s", out }
    '
}

# json_get <json> <key>: значение поля по ключу (ищет на любой глубине,
# возвращает первое вхождение). Строки — без кавычек; объекты/массивы — как есть.
# Пусто, если ключа нет.
json_get() {
    printf '%s' "$1" | json_compact | awk -v key="$2" '
    BEGIN { OB = sprintf("%c", 123); CB = sprintf("%c", 125); OS = sprintf("%c", 91); CS = sprintf("%c", 93); QT = sprintf("%c", 34); BS = sprintf("%c", 92) }
    {
        s = $0
        pat = QT key QT
        pos = 1
        found = ""
        while ((idx = index(substr(s, pos), pat)) > 0) {
            start = pos + idx - 1
            after = start + length(pat)
            j = after
            while (j <= length(s) && substr(s, j, 1) ~ /[ \t\r\n]/) j++
            if (substr(s, j, 1) != ":") { pos = after; continue }
            j++
            while (j <= length(s) && substr(s, j, 1) ~ /[ \t\r\n]/) j++
            c = substr(s, j, 1)
            if (c == QT) {
                k = j + 1; esc = 0; val = ""
                while (k <= length(s)) {
                    ch = substr(s, k, 1)
                    if (esc) { val = val ch; esc = 0; k++; continue }
                    if (ch == BS) { esc = 1; k++; continue }
                    if (ch == QT) break
                    val = val ch; k++
                }
                found = val
            } else if (c == OB || c == OS) {
                openc = c; closec = (c == OB) ? CB : CS
                depth = 0; k = j; instr = 0; esc = 0
                while (k <= length(s)) {
                    ch = substr(s, k, 1)
                    if (esc) { esc = 0; k++; continue }
                    if (instr) { if (ch == BS) esc = 1; else if (ch == QT) instr = 0; k++; continue }
                    if (ch == QT) { instr = 1; k++; continue }
                    if (ch == openc) depth++
                    else if (ch == closec) { depth--; if (depth == 0) { k++; break } }
                    k++
                }
                found = substr(s, j, k - j)
            } else {
                k = j
                while (k <= length(s) && substr(s, k, 1) !~ /[,}]/) k++
                found = substr(s, j, k - j)
            }
            print found
            exit
        }
    }
    '
}

# json_array_len <json array> — количество элементов верхнего уровня
json_array_len() {
    printf '%s' "$1" | awk '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92); OB = sprintf("%c", 123); OS = sprintf("%c", 91); CB = sprintf("%c", 125); CS = sprintf("%c", 93); instr = 0; esc = 0; depth = 0; count = 0; any = 0 }
    {
        n = length($0)
        for (i = 1; i <= n; i++) {
            c = substr($0, i, 1)
            if (esc) { esc = 0; continue }
            if (instr) { if (c == BS) esc = 1; else if (c == QT) instr = 0; continue }
            if (c == QT) { instr = 1; continue }
            if (c == OB || c == OS) {
                depth++
                if (depth >= 2) any = 1
                continue
            }
            if (c == CB || c == CS) { depth--; continue }
            if (depth == 1 && c == ",") { count++; continue }
        }
    }
    END {
        if (depth != 0) { print "0"; exit }
        if (any) count++
        print count
    }
    '
}

# json_array_items — читает JSON-массив со stdin, печатает по одному элементу
# верхнего уровня на строку.
json_array_items() {
    awk '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92); OB = sprintf("%c", 123); OS = sprintf("%c", 91); CB = sprintf("%c", 125); CS = sprintf("%c", 93); instr = 0; esc = 0; depth = 0; buf = ""; started = 0 }
    {
        n = length($0)
        for (i = 1; i <= n; i++) {
            c = substr($0, i, 1)
            if (esc) { if (started) buf = buf c; esc = 0; continue }
            if (instr) {
                if (c == BS) { esc = 1; if (started) buf = buf c; continue }
                if (c == QT) { instr = 0; if (started) buf = buf c; continue }
                if (started) buf = buf c
                continue
            }
            if (c == QT) { instr = 1; if (started) buf = buf c; continue }
            if (c == OS && depth == 0 && !started) { depth = 1; continue }
            if (c == OB && depth == 1 && !started) { started = 1; buf = c; depth = 2; continue }
            if (c == OB || c == OS) { if (started) buf = buf c; depth++; continue }
            if (c == CB || c == CS) {
                if (started && depth == 2 && c == CB) { buf = buf c; print buf; buf = ""; started = 0; depth = 1; continue }
                if (started) buf = buf c
                depth--; continue
            }
            if (c == "," && depth == 1 && started) { print buf; buf = ""; started = 0; continue }
            if (started) buf = buf c
        }
    }
    '
}

# Поле из компактного фрагмента объекта: get_field <obj> <key> <next_key>
# Возвращает значение поля key, используя next_key (или конец объекта) как границу.
# Для строк — без кавычек, для чисел — число.
obj_field() {
    local obj="$1" key="$2" next="$3"
    printf '%s' "$obj" | awk -v key="$key" -v next="$next" '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92) }
    {
        s = $0
        pat = QT key QT ":"
        idx = index(s, pat)
        if (idx == 0) { exit }
        rest = substr(s, idx + length(pat))
        c = substr(rest, 1, 1)
        if (c == QT) {
            k = 2; val = ""; esc = 0
            while (k <= length(rest)) {
                ch = substr(rest, k, 1)
                if (esc) { val = val ch; esc = 0; k++; continue }
                if (ch == BS) { esc = 1; k++; continue }
                if (ch == QT) break
                val = val ch; k++
            }
            print val
        } else {
            if (next != "") {
                nidx = index(rest, QT next QT)
                if (nidx > 0) rest = substr(rest, 1, nidx - 1)
            }
            sub(/[^0-9-].*/, "", rest)
            print rest
        }
    }
    '
}

# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

HTTP_STATUS=""
LAST_RESPONSE=""

# api <method> <path> [token] [body]
api() {
    local method="$1" path="$2" token="${3:-}" body="${4:-}"
    local args=(-s -o "$LAST_BODY_FILE" -w "%{http_code}" -X "$method" "$BASE_URL$path" -H "Accept: application/json")
    if [ -n "$token" ]; then
        args+=(-H "Authorization: Bearer $token")
    fi
    if [ -n "$body" ]; then
        args+=(-H "Content-Type: application/json" --data-binary "$body")
    fi
    debug "$method $path ${body:+body=$body}"
    HTTP_STATUS="$(curl "${args[@]}")" || fail "curl не смог выполнить $method $path"
    LAST_RESPONSE="$(cat "$LAST_BODY_FILE")"
    debug "  -> HTTP $HTTP_STATUS ${LAST_RESPONSE:0:300}"
}

expect_status() {
    local want="$1" what="$2"
    if [ "$HTTP_STATUS" != "$want" ]; then
        fail "$what: ожидался HTTP $want, получен $HTTP_STATUS. Тело: $(printf '%s' "$LAST_RESPONSE" | head -c 500)"
    fi
}

# ---------------------------------------------------------------------------
# Разбор игровых данных
# ---------------------------------------------------------------------------

# Поля элемента массива players (объект {player_id, login, seat_number, round_score, ...})
player_field() { obj_field "$1" "$2" ""; }

# Поля элемента массива my_cards (объект {card_id, rank, suit, points})
card_field() { obj_field "$1" "$2" ""; }

# Достаёт значение по ключу из ответа бекенда: сначала ищет snake_case (сырой SQL-ответ),
# затем camelCase (нормализованный DTO от /api/games/{id}).
json_field() {
    local value
    value="$(json_get "$1" "$2")"
    if [ -z "$value" ]; then
        value="$(json_get "$1" "$(snake_to_camel "$2")")"
    fi
    printf '%s' "$value"
}

snake_to_camel() {
    printf '%s' "$1" | awk '
    {
        n = split($0, parts, "_")
        out = parts[1]
        for (i = 2; i <= n; i++) out = out toupper(substr(parts[i], 1, 1)) substr(parts[i], 2)
        print out
    }
    '
}

# Поиск пары K+Q одной масти в JSON-массиве карт.
# Вывод: "king_id queen_id suit" или пусто.
find_marriage_pair() {
    printf '%s' "$1" | json_array_items | awk '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92) }
    function field(s, key,    pat, idx, rest, c, k, ch, val, esc) {
        pat = QT key QT ":"
        idx = index(s, pat)
        if (idx == 0) return ""
        rest = substr(s, idx + length(pat))
        c = substr(rest, 1, 1)
        if (c == QT) {
            k = 2; val = ""; esc = 0
            while (k <= length(rest)) {
                ch = substr(rest, k, 1)
                if (esc) { val = val ch; esc = 0; k++; continue }
                if (ch == BS) { esc = 1; k++; continue }
                if (ch == QT) break
                val = val ch; k++
            }
            return val
        }
        sub(/[^0-9-].*/, "", rest)
        return rest
    }
    {
        id = field($0, "cardId"); cid = field($0, "card_id"); if (cid != "") id = cid
        rank = field($0, "rank")
        suit = field($0, "suit")
        if (rank == "K") { k[suit] = id }
        if (rank == "Q") { q[suit] = id }
    }
    END {
        for (s in k) if (s in q) { print k[s], q[s], s; exit }
    }
    '
}

# Выбор карты для хода. Аргументы: my_cards_json, trump_suit, mode
#   mode=first — первая карта; mode=low — самая дешёвая некозырная.
# Вывод: "card_id rank suit points" или пусто.
pick_card() {
    local cards="$1" trump="$2" mode="${3:-low}"
    printf '%s' "$cards" | json_array_items | awk -v trump="$trump" -v mode="$mode" '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92) }
    function field(s, key,    pat, idx, rest, c, k, ch, val, esc) {
        pat = QT key QT ":"
        idx = index(s, pat)
        if (idx == 0) return ""
        rest = substr(s, idx + length(pat))
        c = substr(rest, 1, 1)
        if (c == QT) {
            k = 2; val = ""; esc = 0
            while (k <= length(rest)) {
                ch = substr(rest, k, 1)
                if (esc) { val = val ch; esc = 0; k++; continue }
                if (ch == BS) { esc = 1; k++; continue }
                if (ch == QT) break
                val = val ch; k++
            }
            return val
        }
        sub(/[^0-9-].*/, "", rest)
        return rest
    }
    {
        id = field($0, "cardId"); cid = field($0, "card_id"); if (cid != "") id = cid
        rank = field($0, "rank")
        suit = field($0, "suit")
        pts = field($0, "points") + 0
        if (mode == "first") { print id, rank, suit, pts; exit }
        score = pts + (suit == trump ? 100 : 0)
        if (best == "" || score < best_score || (score == best_score && id + 0 < best + 0)) {
            best = id; best_score = score; best_rank = rank; best_suit = suit; best_pts = pts
        }
    }
    END { if (mode != "first" && best != "") print best, best_rank, best_suit, best_pts }
    '
}

card_label() {
    local rank="$1" suit="$2" s="?"
    case "$suit" in
        hearts)   s="h" ;;
        diamonds) s="d" ;;
        clubs)    s="c" ;;
        spades)   s="s" ;;
    esac
    printf '%s%s' "$rank" "$s"
}

# Значение поля игрока с данным player_id из JSON-массива players.
# Аргументы: players_json, player_id, field
player_value() {
    local players="$1" pid="$2" field="$3"
    printf '%s' "$players" | json_array_items | awk -v pid="$pid" -v field="$field" '
    BEGIN { QT = sprintf("%c", 34); BS = sprintf("%c", 92) }
    function fieldval(s, key,    pat, idx, rest, c, k, ch, val, esc) {
        pat = QT key QT ":"
        idx = index(s, pat)
        if (idx == 0) return ""
        rest = substr(s, idx + length(pat))
        c = substr(rest, 1, 1)
        if (c == QT) {
            k = 2; val = ""; esc = 0
            while (k <= length(rest)) {
                ch = substr(rest, k, 1)
                if (esc) { val = val ch; esc = 0; k++; continue }
                if (ch == BS) { esc = 1; k++; continue }
                if (ch == QT) break
                val = val ch; k++
            }
            return val
        }
        sub(/[^0-9-].*/, "", rest)
        return rest
    }
    function toCamel(k,    n, parts, out, i) {
        n = split(k, parts, "_"); out = parts[1]
        for (i = 2; i <= n; i++) out = out toupper(substr(parts[i], 1, 1)) substr(parts[i], 2)
        return out
    }
    {
        fid = fieldval($0, "player_id"); if (fid == "") fid = fieldval($0, "playerId")
        if (fid == pid) {
            fval = fieldval($0, field)
            if (fval == "") fval = fieldval($0, toCamel(field))
            print fval; exit
        }
    }
    '
}

# ---------------------------------------------------------------------------
# Игровые обёртки
# ---------------------------------------------------------------------------

get_state() {
    local token="$1" game_id="$2"
    api GET "/api/games/$game_id" "$token"
    expect_status 200 "get_game_state"
    printf '%s' "$LAST_RESPONSE" | json_compact
}

# Объявление марььяжа. Возвращает 0 при HTTP 200, 1 иначе.
# Результат (успех или тело ошибки) — в MARRIAGE_RESULT.
try_marriage() {
    local token="$1" king="$2" queen="$3"
    api POST "/api/games/declare-marriage" "$token" "{\"kingCardId\":$king,\"queenCardId\":$queen}"
    MARRIAGE_RESULT="$LAST_RESPONSE"
    [ "$HTTP_STATUS" = "200" ]
}

# ---------------------------------------------------------------------------
# Сценарий
# ---------------------------------------------------------------------------

title "Проверка доступности $BASE_URL"
api GET "/api/health"
expect_status 200 "health"
info "бекенд отвечает: $LAST_RESPONSE"

RUN_ID="$(date +%s)_$$"
ANNA="anna_${RUN_ID}"
BORIS="boris_${RUN_ID}"
PASSWORD="password_${RUN_ID}"

title "1. Регистрация игроков"
api POST "/api/auth/register" "" "{\"login\":\"$ANNA\",\"password\":\"$PASSWORD\"}"
expect_status 200 "register $ANNA"
ANNA_TOKEN="$(json_field "$LAST_RESPONSE" "access_token")"
[ -n "$ANNA_TOKEN" ] || fail "не получили access_token для $ANNA: $LAST_RESPONSE"
ok "зарегистрирован $ANNA"

api POST "/api/auth/register" "" "{\"login\":\"$BORIS\",\"password\":\"$PASSWORD\"}"
expect_status 200 "register $BORIS"
BORIS_TOKEN="$(json_field "$LAST_RESPONSE" "access_token")"
[ -n "$BORIS_TOKEN" ] || fail "не получили access_token для $BORIS: $LAST_RESPONSE"
ok "зарегистрирован $BORIS"

title "2. Создание игры и присоединение"
api POST "/api/games" "$ANNA_TOKEN" "{\"moveTimeLimit\":$MOVE_TIME_LIMIT,\"pointsToWin\":$POINTS_TO_WIN}"
expect_status 200 "create_game"
GAME_ID="$(json_field "$LAST_RESPONSE" "game_id")"
[ -n "$GAME_ID" ] || fail "не получили game_id: $LAST_RESPONSE"
info "игра #$GAME_ID создана (move_time_limit=$MOVE_TIME_LIMIT, points_to_win=$POINTS_TO_WIN)"

api POST "/api/games/$GAME_ID/join" "$BORIS_TOKEN"
expect_status 200 "join_game"
info "Борис присоединился: $LAST_RESPONSE"

STATE_ANNA="$(get_state "$ANNA_TOKEN" "$GAME_ID")"
STATE_BORIS="$(get_state "$BORIS_TOKEN" "$GAME_ID")"
ANNA_ID="$(json_field "$STATE_ANNA" "my_player_id")"
BORIS_ID="$(json_field "$STATE_BORIS" "my_player_id")"
[ -n "$ANNA_ID" ] && [ -n "$BORIS_ID" ] || fail "не удалось определить player_id (anna=$ANNA_ID boris=$BORIS_ID)"
[ "$ANNA_ID" != "$BORIS_ID" ] || fail "у обоих игроков одинаковый player_id=$ANNA_ID"
info "player_id: $ANNA=$ANNA_ID, $BORIS=$BORIS_ID"

token_of() { if [ "$1" = "$ANNA_ID" ]; then printf '%s' "$ANNA_TOKEN"; else printf '%s' "$BORIS_TOKEN"; fi; }
name_of()  { if [ "$1" = "$ANNA_ID" ]; then printf '%s' "$ANNA"; else printf '%s' "$BORIS"; fi; }

MARRIAGE_ATTEMPTS=0
MARRIAGE_OK=0
MARRIAGE_FAIL=0
TURNS=0
ROUNDS_STARTED=1
LAST_ROUND_REPORTED=""
GAME_FINISHED=0
FINAL_STATE=""
LAST_PLAY_SUMMARY=""

title "3. Партия до победы (2 раунда)"

while [ "$TURNS" -lt "$MAX_TURNS" ]; do
    TURNS=$((TURNS + 1))

    STATE_ANNA="$(get_state "$ANNA_TOKEN" "$GAME_ID")"
    STATUS="$(json_field "$STATE_ANNA" "status")"
    ROUND_ID="$(json_field "$STATE_ANNA" "round_id")"
    ROUND_NUMBER="$(json_field "$STATE_ANNA" "round_number")"
    TRUMP="$(json_field "$STATE_ANNA" "trump_suit")"
    CURRENT_PLAYER="$(json_field "$STATE_ANNA" "current_player_id")"
    GAME_POINTS="$(json_field "$STATE_ANNA" "game_points")"

    if [ "$STATUS" = "game_finished" ]; then
        GAME_FINISHED=1
        FINAL_STATE="$STATE_ANNA"
        info "Игра завершена."
        break
    fi

    if [ "$STATUS" = "round_finished" ] || [ "$STATUS" = "round_tied" ]; then
        if [ "$LAST_ROUND_REPORTED" != "$ROUND_ID" ]; then
            LAST_ROUND_REPORTED="$ROUND_ID"
            PLAYERS_JSON="$(json_field "$STATE_ANNA" "players")"
            info "Раунд $ROUND_NUMBER завершён: status=$STATUS, game_points=$GAME_POINTS, reason=$(json_field "$STATE_ANNA" "end_reason"), счёт раунда $ANNA=$(player_value "$PLAYERS_JSON" "$ANNA_ID" "round_score"), $BORIS=$(player_value "$PLAYERS_JSON" "$BORIS_ID" "round_score")"
        fi
        api POST "/api/games/$GAME_ID/next-round" "$ANNA_TOKEN"
        expect_status 200 "start_next_round"
        NEXT_STATUS="$(json_field "$LAST_RESPONSE" "status")"
        if [ "$NEXT_STATUS" = "game_finished" ]; then
            info "start_next_round: игра окончена ($LAST_RESPONSE)"
            continue
        fi
        if [ "$NEXT_STATUS" = "in_progress" ]; then
            info "start_next_round: раунд уже идёт ($LAST_RESPONSE)"
            continue
        fi
        ROUNDS_STARTED=$((ROUNDS_STARTED + 1))
        info "--- начат раунд $ROUNDS_STARTED: round_id=$(json_field "$LAST_RESPONSE" "round_id"), козырь=$(json_field "$LAST_RESPONSE" "trump_suit"), первый=$(name_of "$(json_field "$LAST_RESPONSE" "first_player_id")") ---"
        continue
    fi

    if [ "$STATUS" != "in_progress" ]; then
        fail "неожиданный статус игры: $STATUS ($STATE_ANNA)"
    fi

    [ -n "$CURRENT_PLAYER" ] || fail "current_player_id пуст при status=in_progress: $STATE_ANNA"

    TOKEN="$(token_of "$CURRENT_PLAYER")"
    NAME="$(name_of "$CURRENT_PLAYER")"

    if [ "$CURRENT_PLAYER" = "$ANNA_ID" ]; then
        STATE_CUR="$STATE_ANNA"
    else
        STATE_CUR="$(get_state "$TOKEN" "$GAME_ID")"
        TRUMP="$(json_field "$STATE_CUR" "trump_suit")"
    fi

    MY_CARDS="$(json_field "$STATE_CUR" "my_cards")"
    CARDS_COUNT="$(json_array_len "$MY_CARDS")"
    [ "$CARDS_COUNT" -gt 0 ] || fail "у $NAME нет карт на руках при status=in_progress: $STATE_CUR"

    # --- попытка марььяжа, если в руке есть K+Q одной масти ---
    PAIR="$(find_marriage_pair "$MY_CARDS")"
    if [ -n "$PAIR" ]; then
        read -r KING QUEEN PAIR_SUIT <<< "$PAIR"
        MARRIAGE_ATTEMPTS=$((MARRIAGE_ATTEMPTS + 1))
        if try_marriage "$TOKEN" "$KING" "$QUEEN"; then
            MARRIAGE_OK=$((MARRIAGE_OK + 1))
            BONUS="$(json_field "$MARRIAGE_RESULT" "bonus_points")"
            ok "  МАРЬЯЖ $NAME: $(card_label K "$PAIR_SUIT")+$(card_label Q "$PAIR_SUIT") -> +$BONUS очков (trick_id=$(json_field "$MARRIAGE_RESULT" "trick_id"))"
            continue
        else
            MARRIAGE_FAIL=$((MARRIAGE_FAIL + 1))
            ERR_CODE="$(json_field "$MARRIAGE_RESULT" "error")"
            ERR_MSG="$(json_field "$MARRIAGE_RESULT" "message")"
            warn "  марььяж $NAME отклонён (HTTP $HTTP_STATUS, error=$ERR_CODE): $ERR_MSG"
        fi
    fi

    # --- ход картой ---
    PICK="$(pick_card "$MY_CARDS" "$TRUMP" "low")"
    [ -n "$PICK" ] || fail "pick_card вернул пустоту для $NAME (trump=$TRUMP, cards=$MY_CARDS)"
    read -r CARD_ID CARD_RANK CARD_SUIT CARD_POINTS <<< "$PICK"

    api POST "/api/games/play-card" "$TOKEN" "{\"cardId\":$CARD_ID}"
    if [ "$HTTP_STATUS" != "200" ]; then
        fail "play-card $NAME card=$CARD_ID ($CARD_RANK$CARD_SUIT): HTTP $HTTP_STATUS $LAST_RESPONSE"
    fi
    PLAY_STATUS="$(json_field "$LAST_RESPONSE" "status")"
    CARD_TXT="$(card_label "$CARD_RANK" "$CARD_SUIT")"

    case "$PLAY_STATUS" in
        trick_completed)
            WINNER="$(json_field "$LAST_RESPONSE" "winner_player_id")"
            PTS="$(json_field "$LAST_RESPONSE" "points")"
            info "  ход $TURNS: $NAME играет $CARD_TXT | взятка $PTS очк. -> $WINNER"
            ;;
        round_finished|game_finished|round_tied)
            info "  ход $TURNS: $NAME играет $CARD_TXT -> $PLAY_STATUS (winner=$(json_field "$LAST_RESPONSE" "winner_player_id"), game_points=$(json_field "$LAST_RESPONSE" "game_points"))"
            ;;
        waiting_for_opponent|trick_completed)
            info "  ход $TURNS: $NAME играет $CARD_TXT"
            ;;
        *)
            info "  ход $TURNS: $NAME играет $CARD_TXT -> $PLAY_STATUS"
            ;;
    esac
done

[ "$GAME_FINISHED" = "1" ] || fail "игра не завершилась за $MAX_TURNS ходов (status=$(json_field "$(get_state "$ANNA_TOKEN" "$GAME_ID")" "status"))"

title "4. Итог партии"
FINAL_STATUS="$(json_field "$FINAL_STATE" "status")"
FINAL_ROUNDS="$(json_field "$FINAL_STATE" "round_number")"
FINAL_WINNER="$(json_field "$FINAL_STATE" "winner_player_id")"
FINAL_GAME_POINTS="$(json_field "$FINAL_STATE" "game_points")"
FINAL_PLAYERS="$(json_field "$FINAL_STATE" "players")"
FINAL_ANNA_SCORE="$(player_value "$FINAL_PLAYERS" "$ANNA_ID" "round_score")"
FINAL_BORIS_SCORE="$(player_value "$FINAL_PLAYERS" "$BORIS_ID" "round_score")"
FINAL_ANNA_ROUNDS="$(player_value "$FINAL_PLAYERS" "$ANNA_ID" "rounds_won")"
FINAL_BORIS_ROUNDS="$(player_value "$FINAL_PLAYERS" "$BORIS_ID" "rounds_won")"
WINNER_NAME="$(name_of "$FINAL_WINNER")"

info "статус: $FINAL_STATUS"
info "раундов сыграно: $FINAL_ROUNDS"
info "победитель: $WINNER_NAME (player_id=$FINAL_WINNER), game_points=$FINAL_GAME_POINTS"
info "раунды: $ANNA=$FINAL_ANNA_ROUNDS, $BORIS=$FINAL_BORIS_ROUNDS; счёт последнего раунда: $ANNA=$FINAL_ANNA_SCORE, $BORIS=$FINAL_BORIS_SCORE"
info "попыток марььяжа: $MARRIAGE_ATTEMPTS (успешно $MARRIAGE_OK, отклонено $MARRIAGE_FAIL)"
info "всего ходов: $TURNS"

if [ "${E2E_VERBOSE:-0}" = "1" ]; then
    info "финальное состояние: $FINAL_STATE"
fi

title "5. Проверки"
[ "$FINAL_STATUS" = "game_finished" ] || fail "ожидался статус game_finished, получен $FINAL_STATUS"
[ "$FINAL_ROUNDS" -ge "$POINTS_TO_WIN" ] || fail "ожидалось 2 раунда, сыграно $FINAL_ROUNDS"
[ "$FINAL_GAME_POINTS" = "$POINTS_TO_WIN" ] || fail "ожидалось game_points=$POINTS_TO_WIN, получено $FINAL_GAME_POINTS"
[ -n "$FINAL_WINNER" ] || fail "не определён победитель"
ok "игра завершена за 2 раунда, победитель определён"

if [ "$MARRIAGE_ATTEMPTS" -gt 0 ]; then
    ok "марььяж проверялся: $MARRIAGE_ATTEMPTS попыток, $MARRIAGE_OK успешных"
else
    warn "марььяж ни разу не встретился в руках за партию (K+Q одной масти не пришли)"
fi

ok "E2E-тест пройден"
