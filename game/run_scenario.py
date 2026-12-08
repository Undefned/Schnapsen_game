# run_scenario.py
import json, hashlib, psycopg2, re, textwrap
from datetime import datetime, timezone

def sha256(path):
    return hashlib.sha256(open(path, 'rb').read()).hexdigest()

def format_query(statement, width=100):
    """Return a readable, complete query as a JSON array of display lines."""
    display_lines = []
    for source_line in statement.strip().splitlines():
        source_line = source_line.strip()
        if not source_line:
            continue
        display_lines.extend(textwrap.wrap(
            source_line,
            width=width,
            break_long_words=False,
            break_on_hyphens=False,
            replace_whitespace=False,
            drop_whitespace=True,
        ) or [source_line])
    return display_lines

conn = psycopg2.connect(host="127.0.0.1", port=55432,
                        user="gameuser", password="verybigniggapass",
                        dbname="schnapsen_66")
conn.autocommit = False
cur = conn.cursor()

sql = open("scenario.sql", encoding="utf-8").read()

# Разбиваем по ; (грубо, но для лабы ок)
# SQL comments are removed before splitting so comment-only chunks aren't sent to PostgreSQL.
sql = re.sub(r"--[^\n]*", "", sql)
statements = [s.strip() for s in sql.split(";") if s.strip()]

out = []
try:
    for stmt in statements:
        cur.execute("SAVEPOINT scenario_step")
        try:
            cur.execute(stmt)
            if cur.description:  # был SELECT
                rows = cur.fetchall()
                out.append({"query": format_query(stmt), "result": rows})
            else:
                out.append({"query": format_query(stmt), "result": None})
            cur.execute("RELEASE SAVEPOINT scenario_step")
        except Exception as e:
            cur.execute("ROLLBACK TO SAVEPOINT scenario_step")
            cur.execute("RELEASE SAVEPOINT scenario_step")
            out.append({"query": format_query(stmt), "error": str(e)})
    
    conn.commit()  # Коммитим всю транзакцию
except Exception as e:
    conn.rollback()
    print(f"FATAL ERROR: {e}")
finally:
    cur.close()
    conn.close()

meta = {
    "completed_at_utc": datetime.now(timezone.utc).isoformat(),
    "steps": len(out),
    "source_sha256": {
        "schema.sql": sha256("schema.sql"),
        "functions.sql": sha256("functions.sql"),
        "scenario.sql": sha256("scenario.sql"),
        "sql/actions/declare_schnapsen.sql": sha256("sql/actions/declare_schnapsen.sql"),
    }
}
json.dump({"meta": meta, "steps": out}, open("output.json", "w", encoding="utf-8"),
          ensure_ascii=False, indent=2, default=str)
print(f"OK: {len(out)} steps -> output.json")
