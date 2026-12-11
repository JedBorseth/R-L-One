"""Load an OrderlineBOX snapshot (see extract.py) into one SQLite database file.

The file holds everything the extractor read, whether or not RL One imports it: one row per
record with its JSON, one row per line of every list and report, the PDFs of reports that
only print, the errors and the manifest. It is one file, so it can be copied to as many
machines as you like, and any SQLite tool reads it (``sqlite3``, DB Browser for SQLite,
DuckDB, Python). It needs nothing but Python 3:

    python3 tools/orderline-export/archive.py ~/orderline-export/2026-12-12 \\
        --db ~/orderline-export/orderline-archive.sqlite

Loading again is safe: records are replaced by their latest copy, so run it after every
extract. The tables:

``records``  stage, key, fetched_at, complete, data (JSON): every record of the snapshot.
``rows``     stage, key, row_no, data (JSON): each row of a list or report record.
``files``    stage, key, filename, content: PDFs (reports OrderlineBOX only prints).
``errors``   at, stage, key, error: what could not be read (errors.jsonl).
``meta``     key, value: the manifest, when the archive was loaded.

and one view per list and report, ``list_<name>`` / ``report_<name>``, with a column per
field, e.g. ``SELECT * FROM list_customers``. Query a record's JSON with ``json_extract``:

    SELECT key, json_extract(data, '$.name') FROM records WHERE stage = 'customers';
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import sqlite3
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS records (
    stage TEXT NOT NULL,
    key TEXT NOT NULL,
    fetched_at TEXT,
    complete INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (stage, key)
);
CREATE TABLE IF NOT EXISTS rows (
    stage TEXT NOT NULL,
    key TEXT NOT NULL,
    row_no INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (stage, key, row_no)
);
CREATE TABLE IF NOT EXISTS files (
    stage TEXT NOT NULL,
    key TEXT NOT NULL,
    filename TEXT NOT NULL,
    content BLOB NOT NULL,
    PRIMARY KEY (stage, key)
);
CREATE TABLE IF NOT EXISTS errors (
    at TEXT,
    stage TEXT,
    key TEXT,
    error TEXT
);
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

# Stages whose records are lists of rows, and the prefix of their views.
ROW_STAGES = {
    "lists": "list",
    "reports": "report",
    "other_reports": "report",
    "history_reports": "report",
}
_YEAR = re.compile(r"-(\d{4})$")
_IDENT = re.compile(r"[^a-z0-9_]")


def view_name(stage: str, key: str) -> str:
    """`list_orders_by_date`, `report_gross_profit` (a history report's years share a view)."""
    if stage == "history_reports":
        key = _YEAR.sub("", key)
    return f"{ROW_STAGES[stage]}_{_IDENT.sub('_', key.lower())}"


def load(snapshot: Path, db: Path) -> dict[str, int]:
    """Load (or refresh) `snapshot` into `db`; returns record counts by stage."""
    manifest_path = snapshot / "manifest.json"
    if not manifest_path.exists():
        raise SystemExit(f"{snapshot} has no manifest.json: not a snapshot")
    manifest = json.loads(manifest_path.read_text())
    counts: dict[str, int] = {}
    con = sqlite3.connect(db)
    try:
        con.executescript(SCHEMA)
        with con:
            for stage_dir in sorted(p for p in snapshot.iterdir() if p.is_dir()):
                stage = stage_dir.name
                for path in sorted(stage_dir.glob("*.json")):
                    _load_record(con, stage, json.loads(path.read_text()))
                    counts[stage] = counts.get(stage, 0) + 1
            con.execute("DELETE FROM errors")
            errors_path = snapshot / "errors.jsonl"
            if errors_path.exists():
                for line in errors_path.read_text().splitlines():
                    if line.strip():
                        e = json.loads(line)
                        con.execute(
                            "INSERT INTO errors VALUES (?, ?, ?, ?)",
                            (e.get("at"), e.get("stage"), e.get("key"), e.get("error")),
                        )
            for key, value in (
                ("manifest", json.dumps(manifest)),
                ("snapshot", str(snapshot.resolve())),
                ("loaded_at", datetime.now(UTC).isoformat()),
            ):
                con.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))
            _create_views(con)
    finally:
        con.close()
    return counts


def _load_record(con: sqlite3.Connection, stage: str, record: dict[str, Any]) -> None:
    key = str(record["key"])
    data = record.get("data") or {}
    pdf = data.get("pdf_base64") if isinstance(data, dict) else None
    if pdf is not None:
        filename = data.get("filename") or f"{key}.pdf"
        con.execute(
            "INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?)",
            (stage, key, filename, base64.b64decode(pdf)),
        )
        data = {k: v for k, v in data.items() if k != "pdf_base64"} | {"file": filename}
    con.execute(
        "INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?, ?)",
        (
            stage,
            key,
            record.get("fetched_at"),
            int(bool(record.get("complete", True))),
            _json(data),
        ),
    )
    if stage in ROW_STAGES or stage == "account_history":
        con.execute("DELETE FROM rows WHERE stage = ? AND key = ?", (stage, key))
        rows = data.get("rows") if isinstance(data, dict) else None
        con.executemany(
            "INSERT INTO rows VALUES (?, ?, ?, ?)",
            ((stage, key, i, _json(row)) for i, row in enumerate(rows or [])),
        )


def _json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, default=str)


def _create_views(con: sqlite3.Connection) -> None:
    """A view per list and report with one column per field the rows hold."""
    for (name,) in con.execute(
        "SELECT name FROM sqlite_master WHERE type = 'view' AND (name LIKE 'list\\_%' ESCAPE '\\'"
        " OR name LIKE 'report\\_%' ESCAPE '\\')"
    ).fetchall():
        con.execute(f'DROP VIEW "{name}"')
    groups: dict[str, list[tuple[str, str]]] = {}
    for stage, key in con.execute(
        "SELECT stage, key FROM records WHERE stage IN"
        " ('lists', 'reports', 'other_reports', 'history_reports')"
        " ORDER BY stage, key"
    ):
        groups.setdefault(view_name(stage, key), []).append((stage, key))
    for view, members in groups.items():
        columns: dict[str, None] = {}
        for stage, key in members:
            for (row,) in con.execute(
                "SELECT data FROM rows WHERE stage = ? AND key = ? LIMIT 200",
                (stage, key),
            ):
                parsed = json.loads(row)
                if isinstance(parsed, dict):
                    columns.update(dict.fromkeys(parsed))
        taken = {"stage", "key", "row_no"}  # SQLite names ignore case
        names = []
        for c in columns:
            if '"' not in c and c.lower() not in taken:
                taken.add(c.lower())
                names.append(c)
        selects = ", ".join(
            f'json_extract(data, \'$."{c.replace(chr(39), chr(39) * 2)}"\') AS "{c}"'
            for c in names
        )
        where = " OR ".join(
            f"(stage = '{s}' AND key = '{k.replace(chr(39), chr(39) * 2)}')"
            for s, k in members
        )
        body = f"stage, key, row_no{', ' + selects if selects else ''}"
        con.execute(f'CREATE VIEW "{view}" AS SELECT {body} FROM rows WHERE {where}')


def _refuse_repo_path(path: Path) -> None:
    """The archive holds live business data; it must not land in a git checkout."""
    for parent in [path.resolve(), *path.resolve().parents]:
        if (parent / ".git").exists():
            raise SystemExit(
                f"{path} is inside the git checkout {parent}; keep it outside"
            )


def main() -> None:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    p.add_argument(
        "snapshot", type=Path, help="the snapshot directory extract.py wrote"
    )
    p.add_argument(
        "--db", type=Path, required=True, help="the SQLite file to create or update"
    )
    args = p.parse_args()
    _refuse_repo_path(args.db)
    counts = load(args.snapshot, args.db)
    print(json.dumps(counts, indent=1, sort_keys=True))
    print(f"archive: {args.db} ({sum(counts.values())} records)")


if __name__ == "__main__":
    sys.exit(main())
