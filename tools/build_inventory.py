"""Build the function inventory from the old-system connector's menu snapshot and coverage register.

Run from the connector repo so its package is importable:
    cd ../orderlineconnector && uv run python ../orderline-rebuild/tools/build_inventory.py
Writes data/function_inventory.json and docs/function-inventory.md in this project.
"""

import json
from collections import Counter
from pathlib import Path

from orderline_connector.coverage import all_coverage, load_snapshot

OUT = Path(__file__).resolve().parent.parent

cov = all_coverage()
rows = []
for item in load_snapshot():
    c = cov.get(item.program)
    rows.append(
        {
            "section": item.section,
            "label": item.label,
            "program": item.program,
            "status": c.status if c else "unknown",
            "connector_serves": c.where if c else "",
            "note": c.note if c else "",
        }
    )

(OUT / "data" / "function_inventory.json").write_text(json.dumps(rows, indent=2) + "\n")

lines = [
    "# the old system function inventory",
    "",
    "Every program on the old system's menu (211 menu entries, 192 distinct programs, as RL Packaging's user sees it), generated",
    "by `tools/build_inventory.py` from the old-system connector's `menu_snapshot.json` and",
    "`coverage.py`. `status` is the connector's status for that screen (built, partial,",
    "covered_elsewhere, mapped, excluded); the note is what is known about the screen.",
    "Functional detail and what it takes to rebuild each one live in `docs/functional/`.",
    "",
]
counts = Counter(r["status"] for r in rows)
lines += ["| Status | Count |", "| --- | ---: |"]
lines += [f"| `{k}` | {v} |" for k, v in counts.most_common()]
lines += [f"| **total** | **{len(rows)}** |", ""]
section = None
for r in rows:
    if r["section"] != section:
        section = r["section"]
        lines += ["", f"## {section}", "", "| Program | Menu label | Connector status | Notes |",
                  "| --- | --- | --- | --- |"]
    note = r["note"].replace("|", "\\|").replace("\n", " ")
    lines.append(f"| `{r['program']}` | {r['label']} | `{r['status']}` | {note} |")
(OUT / "docs" / "function-inventory.md").write_text("\n".join(lines) + "\n")
print(len(rows), dict(counts))
