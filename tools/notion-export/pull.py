#!/usr/bin/env python3
"""Copy the sales team's Notion CRM out of Notion, for `pnpm import:notion`.

    NOTION_TOKEN_FILE=<file holding the secret> python3 -I tools/notion-export/pull.py <out dir>

Reads, through the Notion API, the "Sales CRM" database in R&L Pipeline and the page of every
company in it, and writes:

    <out>/sales_crm.json        {"database": …, "rows": [every row]}
    <out>/bodies/<page id>.json the page's blocks, children nested under "children"

plus the small databases next to it (quotes lost, people, meetings) for the record. It only
reads. Pages already written are skipped, so a run that stops continues where it stopped.

The token is an internal integration's secret (notion.so/profile/integrations, "Read content"
only), with the R&L Pipeline page shared to the integration under Connections. Put it in a file
and name the file in NOTION_TOKEN_FILE, or set NOTION_TOKEN.

The export holds live business data (companies, people, notes): it refuses a directory inside
a git checkout. See docs/notion-import.md.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.notion.com/v1/"
VERSION = "2022-06-28"

#: The databases to copy: file name -> database id. `sales_crm` is the one the import reads.
DATABASES = {
    "sales_crm": "14dfa70e-ef1f-81ba-afc7-ea8846f828ae",
    "quotes_lost": "177fa70e-ef1f-80ae-8393-c49354b7aee5",
    "people": "d3dfa70e-ef1f-82df-b0d8-014512d331ec",
    "meetings": "14cfa70e-ef1f-804f-8789-fdc006986ac4",
}

#: Blocks whose children are other pages or databases, not part of this page's text.
OWN_PAGES = {"child_page", "child_database"}


def token() -> str:
    path = os.environ.get("NOTION_TOKEN_FILE")
    value = Path(path).read_text().strip() if path else os.environ.get("NOTION_TOKEN", "").strip()
    if not value:
        sys.exit("pull.py: set NOTION_TOKEN_FILE (a file holding the secret) or NOTION_TOKEN")
    return value


def refuse_repo_dir(out: Path) -> None:
    for parent in [out, *out.parents]:
        if (parent / ".git").exists():
            sys.exit(f"pull.py: {out} is inside a git checkout; keep the export outside any repository")


class Notion:
    def __init__(self, secret: str) -> None:
        self.secret = secret

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        """One request; backs off on rate limits and server errors (Notion allows ~3 a second)."""
        for attempt in range(8):
            request = urllib.request.Request(
                API + path,
                method=method,
                data=json.dumps(body).encode() if body is not None else None,
                headers={
                    "Authorization": f"Bearer {self.secret}",
                    "Notion-Version": VERSION,
                    "Content-Type": "application/json",
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                if error.code in (429, 500, 502, 503, 504):
                    time.sleep(min(2**attempt, 60))
                    continue
                detail = json.load(error)
                sys.exit(f"pull.py: Notion refused {path}: {detail.get('message', error)}")
            except (urllib.error.URLError, TimeoutError):
                time.sleep(min(2**attempt, 60))
        sys.exit(f"pull.py: Notion did not answer {path}")

    def rows(self, database: str) -> list:
        rows, cursor = [], None
        while True:
            body = {"page_size": 100, **({"start_cursor": cursor} if cursor else {})}
            page = self.call("POST", f"databases/{database}/query", body)
            rows += page["results"]
            if not page.get("has_more"):
                return rows
            cursor = page["next_cursor"]

    def blocks(self, block: str) -> list:
        out, cursor = [], None
        while True:
            query = f"blocks/{block}/children?page_size=100" + (f"&start_cursor={cursor}" if cursor else "")
            page = self.call("GET", query)
            out += page["results"]
            if not page.get("has_more"):
                break
            cursor = page["next_cursor"]
        for child in out:
            if child.get("has_children") and child["type"] not in OWN_PAGES:
                child["children"] = self.blocks(child["id"])
        return out


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    out = Path(sys.argv[1]).resolve()
    refuse_repo_dir(out)
    (out / "bodies").mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    notion = Notion(token())

    for name, database in DATABASES.items():
        rows = notion.rows(database)
        meta = notion.call("GET", f"databases/{database}")
        (out / f"{name}.json").write_text(json.dumps({"database": meta, "rows": rows}))
        print(f"{name}: {len(rows)} rows", flush=True)

    rows = json.loads((out / "sales_crm.json").read_text())["rows"]
    for i, row in enumerate(rows, 1):
        target = out / "bodies" / f"{row['id']}.json"
        if target.exists():
            continue
        partial = target.with_suffix(".tmp")
        partial.write_text(json.dumps(notion.blocks(row["id"])))
        partial.replace(target)
        if i % 100 == 0:
            print(f"pages: {i} of {len(rows)}", flush=True)
    print(f"done: {len(rows)} pages in {out}", flush=True)


if __name__ == "__main__":
    main()
