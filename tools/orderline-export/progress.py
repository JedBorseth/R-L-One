"""Show how far an extract has got. Reads only the snapshot directory, so it can run any time,
alongside the extractor, with nothing but Python 3:

    python3 tools/orderline-export/progress.py ~/orderline-export/snapshot

Each stage's records on disk against the number it will hold (worked out from the lists
already read, so later stages show `?` until then), its errors, and for the stage running
now its rate and time left. `watch -n 60 python3 .../progress.py <snapshot>` keeps it on
screen.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from collections import Counter
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import extract

STALE_AFTER = 15 * 60  # seconds without a new record before a running stage looks stopped


def _ago(seconds: float) -> str:
    seconds = max(0, int(seconds))
    if seconds < 90:
        return f"{seconds}s"
    if seconds < 90 * 60:
        return f"{seconds // 60}m"
    if seconds < 48 * 3600:
        return f"{seconds // 3600}h {seconds % 3600 // 60:02d}m"
    return f"{seconds // 86400}d {seconds % 86400 // 3600}h"


def _local(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone().strftime("%a %H:%M")


def _service_state(unit: str) -> str | None:
    if not shutil.which("systemctl"):
        return None
    try:
        out = subprocess.run(
            ["systemctl", "--user", "is-active", unit],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() or None


def report(snapshot: Path, unit: str | None = None, now: float | None = None) -> str:
    now = time.time() if now is None else now
    manifest_path = snapshot / "manifest.json"
    if not manifest_path.exists():
        return f"{snapshot}: no manifest.json yet (the extract has not started here)"
    manifest = json.loads(manifest_path.read_text())
    since = date.fromisoformat(manifest.get("since", "2010-01-01"))
    today = date.today()
    extractor = extract.Extractor(
        None,  # type: ignore[arg-type]  # only reads the snapshot on disk
        extract.Store(snapshot),
        extract.Pacer(delay=0, retries=0),
        since=since,
        today=today,
        calendar_years=list(range(since.year, today.year + 2)),
    )
    stages = manifest.get("stages", {})
    running = manifest.get("running")

    newest = 0.0
    files: dict[str, list[float]] = {}
    for stage in extract.STAGES:
        d = snapshot / stage
        mtimes = [p.stat().st_mtime for p in d.glob("*.json")] if d.exists() else []
        files[stage] = mtimes
        newest = max([newest, *mtimes])

    errors: Counter[str] = Counter()
    last_errors: list[dict[str, str]] = []
    errors_path = snapshot / "errors.jsonl"
    if errors_path.exists():
        for line in errors_path.read_text().splitlines():
            if line.strip():
                e = json.loads(line)
                errors[e.get("stage", "?")] += 1
                last_errors = [*last_errors[-2:], e]

    out = [f"OrderlineBOX extract: {snapshot}"]
    state = _service_state(unit) if unit else None
    if state:
        out.append(f"service {unit}: {state}")
    if running:
        stale = newest and now - newest > STALE_AFTER
        what = "stopped during" if stale else "running"
        out.append(
            f"{what}: {running['stage']} (since {_local(running['started_at'])},"
            f" {_ago(now - datetime.fromisoformat(running['started_at']).timestamp())} ago)"
        )
    elif manifest.get("complete"):
        out.append("finished: every stage has run")
    else:
        out.append("not running")
    if newest:
        out.append(f"last record saved {_ago(now - newest)} ago")
    out.append(f"requests so far: {manifest.get('requests', 0):,}")
    out.append("")
    out.append(f"{'stage':<17}{'records':>9}{'of':>9}{'done':>7}{'errors':>8}  status")

    for stage in extract.STAGES:
        have = len(files[stage])
        expected = extractor.expected(stage)
        pct = f"{min(100, 100 * have // expected)}%" if expected else ""
        if expected == 0:
            pct = "100%"
        status = ""
        if running and running["stage"] == stage:
            started = datetime.fromisoformat(running["started_at"]).timestamp()
            fresh = sum(1 for m in files[stage] if m >= started)
            hours = (now - started) / 3600
            if fresh and hours > 0:
                rate = fresh / hours
                status = f"running, {rate:,.0f}/h"
                if expected and expected > have:
                    status += f", ~{_ago((expected - have) / rate * 3600)} left"
            else:
                status = "running"
        elif stage in stages:
            status = f"done {_local(stages[stage]['finished_at'])}"
        shown = "?" if expected is None else f"{expected:,}"
        out.append(
            f"{stage:<17}{have:>9,}{shown:>9}{pct:>7}{errors.get(stage, 0):>8}  {status}".rstrip()
        )

    total_errors = sum(errors.values())
    if total_errors:
        out.append("")
        out.append(f"errors logged: {total_errors} (errors.jsonl); latest:")
        for e in last_errors:
            out.append(f"  {e.get('stage')} {e.get('key')}: {e.get('error')}")
    return "\n".join(out)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("snapshot", type=Path, help="the snapshot directory the extractor writes")
    p.add_argument(
        "--unit",
        default="orderline-export",
        help="systemd user service to show the state of (default orderline-export)",
    )
    args = p.parse_args()
    print(report(args.snapshot, args.unit))


if __name__ == "__main__":
    main()
