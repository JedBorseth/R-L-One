"""Copy everything RL One needs out of OrderlineBOX into a snapshot directory, read-only.

Run it with the OrderlineConnector's environment, which holds the client and the login
(`.env` in the connector checkout); this script never sees or stores a password:

    uv run --project ~/orderlineconnector python tools/orderline-export/extract.py \\
        --out ~/orderline-export/2026-12-20

It only calls reads: enquiries, reference tables, vetted report and export screens, and the
connector's detail getters registered with ``writes=False``. Every one of them is listed in
an allowlist below and checked against the connector's own registry before the first
request, so a write can never be reached from here.

It is gentle with Coretime: one session, one request at a time (``max_concurrency=1``), a
pause between requests (``--delay``), and exponential backoff when the server or the network
fails. Each record is written to its own file as soon as it is read, so an interrupted run
picks up where it stopped: run the same command again. ``--only`` re-runs some stages,
``--refresh`` reads records again even if they are on disk, ``--limit`` caps each detail
stage for a smoke test.

The snapshot format (one JSON file per record, ``manifest.json`` at the top) is what
``pnpm import:orderline`` reads; see docs/orderline-migration.md.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import logging
import random
import re
import sys
import time
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Protocol

log = logging.getLogger("orderline-export")

FORMAT = "rl-one-orderline-snapshot"
FORMAT_VERSION = 1

# ---- what this script may call ---------------------------------------------------------
# Detail reads from the connector's operation registry. Each must be registered there with
# writes=False; `check_read_only` refuses to start otherwise.
READ_OPERATIONS = frozenset(
    {
        "reference_data",
        "get_customer",
        "get_prospect",
        "get_supplier",
        "get_spec",
        "spec_prices",
        "get_spec_notes",
        "get_sales_order",
        "get_job",
        "get_despatches",
        "get_purchase_order",
        "get_stock_pallets",
        "get_invoice",
        "get_invoice_status",
        "get_production_calendar",
    }
)

# Report and export screens (vetted read-only by the connector: Print/Export only spools a
# file on the OrderlineBOX server).
REPORTS = frozenset(
    {
        "export-specifications",
        "export-customer-contacts",
        "export-supplier-contacts",
        "material-prices",
        "styles",
        "finished-stock",
        "material-stock",
        "located-stock",
    }
)

FAR_FUTURE = "2099-12-31"

# (snapshot name, enquiry key, params). `{since}` / `{today}` are filled in at run time.
LISTS: tuple[tuple[str, str, dict[str, Any]], ...] = (
    ("customers", "customers", {}),
    ("prospects", "prospects", {}),
    ("suppliers", "suppliers", {}),
    ("materials", "materials", {}),
    ("styles", "styles", {}),
    ("machines", "machines", {}),
    ("formes", "formes", {}),
    ("stereos", "stereos", {}),
    ("specifications", "specifications", {}),
    ("stock-board", "stock-board", {}),
    ("stock", "stock", {"kind": "all"}),
    ("crm-task-types", "crm-task-types", {}),
    ("crm-tasks-outstanding", "crm-tasks", {"status": "outstanding", "due_by": FAR_FUTURE}),
    ("crm-tasks-complete", "crm-tasks", {"status": "complete", "due_by": FAR_FUTURE}),
    ("invoices", "invoices", {}),
    ("credit-notes", "invoices", {"credit_notes": True}),
    ("invoices-awaiting-printing", "invoices-awaiting-printing", {}),
    ("invoices-not-updated", "invoices-not-updated", {}),
    ("orders-by-date", "orders-by-date", {"date_from": "{since}", "date_to": "{today}"}),
    (
        "po-order-book",
        "po-order-book",
        {"date_from": "{since}", "date_to": "{today}", "category": "all"},
    ),
    ("despatch-history", "despatch-history", {"date_from": "{since}", "date_to": "{today}"}),
)
ENQUIRIES = frozenset(key for _, key, _ in LISTS)

# (snapshot name, report key, params)
REPORT_RUNS: tuple[tuple[str, str, dict[str, Any]], ...] = (
    ("export-specifications", "export-specifications", {}),
    ("export-customer-contacts", "export-customer-contacts", {}),
    ("export-supplier-contacts", "export-supplier-contacts", {}),
    ("material-prices", "material-prices", {}),
    ("styles", "styles", {}),
    ("finished-stock", "finished-stock", {"parts": "all"}),
    ("material-stock", "material-stock", {"parts": "all"}),
    ("located-stock-finished", "located-stock", {"type": "finished"}),
    ("located-stock-raw-material", "located-stock", {"type": "raw_material"}),
)
MAX_PAGES = 500
MAX_ROWS = 50_000

STAGES = (
    "reference",
    "lists",
    "reports",
    "customers",
    "prospects",
    "suppliers",
    "specs",
    "sales_orders",
    "jobs",
    "despatches",
    "purchase_orders",
    "stock",
    "invoices",
    "calendars",
)


# ---- the connection --------------------------------------------------------------------
class Source(Protocol):
    """Where records come from. `ConnectorSource` in real runs, a fake in tests. Every
    method returns plain JSON data."""

    def reference_tables(self) -> list[str]: ...
    async def enquiry(self, key: str, params: dict[str, Any]) -> dict[str, Any]: ...
    async def report(self, key: str, params: dict[str, Any]) -> dict[str, Any]: ...
    async def operation(self, name: str, args: dict[str, Any]) -> dict[str, Any]: ...


class PermanentError(Exception):
    """The record can't be read (not on file, rejected input): recorded, not retried."""


class TransientError(Exception):
    """The server or the network failed: retried with backoff."""


def check_read_only() -> None:
    """Refuse to run unless every call this script can make is a registered read."""
    from orderline_connector.reports.definitions import BY_KEY as REPORTS_BY_KEY
    from orderline_connector.screens.registry import BY_KEY as ENQUIRIES_BY_KEY
    from orderline_connector.writes.registry import OPERATIONS

    by_name = {o.name: o for o in OPERATIONS}
    problems = [
        f"operation {name!r} is {'not registered' if name not in by_name else 'a write'}"
        for name in sorted(READ_OPERATIONS)
        if name not in by_name or by_name[name].writes
    ]
    problems += [f"enquiry {k!r} is unknown" for k in ENQUIRIES if k not in ENQUIRIES_BY_KEY]
    problems += [f"report {k!r} is unknown" for k in REPORTS if k not in REPORTS_BY_KEY]
    if problems:
        raise SystemExit("refusing to run: " + "; ".join(problems))


class ConnectorSource:
    """Reads through the OrderlineConnector library: one logged-in session, one request at
    a time, re-login on a rejected session (the client does that itself)."""

    def __init__(self, env_file: Path | None) -> None:
        from orderline_connector.client import OrderlineClient
        from orderline_connector.config import Settings

        kwargs: dict[str, Any] = {"max_concurrency": 1}
        if env_file is not None:
            kwargs["_env_file"] = str(env_file)
        self.client = OrderlineClient(Settings(**kwargs))

    async def aclose(self) -> None:
        await self.client.aclose()

    def reference_tables(self) -> list[str]:
        from orderline_connector.reference.tables import TABLES

        return [t.key for t in TABLES]

    async def _guard(self, call: Callable[[], Awaitable[Any]]) -> dict[str, Any]:
        import httpx
        from orderline_connector.errors import (
            LoginError,
            ParseError,
            ScreenError,
            ServerFileError,
            SessionExpiredError,
        )

        try:
            result = await call()
        except LoginError:
            raise  # wrong credentials: stop the run, retrying would lock the account out
        except (ScreenError, ParseError) as exc:
            raise PermanentError(f"{type(exc).__name__}: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code >= 500 or exc.response.status_code == 429:
                raise TransientError(f"HTTP {exc.response.status_code}") from exc
            raise PermanentError(f"HTTP {exc.response.status_code}") from exc
        except (httpx.TransportError, SessionExpiredError, ServerFileError) as exc:
            raise TransientError(f"{type(exc).__name__}: {exc}") from exc
        return result.model_dump(mode="json")

    async def enquiry(self, key: str, params: dict[str, Any]) -> dict[str, Any]:
        from orderline_connector.screens.engine import run_enquiry
        from orderline_connector.screens.registry import BY_KEY

        if key not in ENQUIRIES:
            raise AssertionError(f"enquiry {key!r} is not on the allowlist")
        enq = BY_KEY[key]
        model = enq.params.model_validate({"max_pages": MAX_PAGES, **params})
        return await self._guard(lambda: run_enquiry(self.client, enq, model))

    async def report(self, key: str, params: dict[str, Any]) -> dict[str, Any]:
        from orderline_connector.reports.definitions import BY_KEY
        from orderline_connector.reports.engine import run_report

        if key not in REPORTS:
            raise AssertionError(f"report {key!r} is not on the allowlist")
        report = BY_KEY[key]
        extra = {"format": "csv"} if "format" in report.params.model_fields else {}
        model = report.params.model_validate({"max_rows": MAX_ROWS, **extra, **params})
        return await self._guard(lambda: run_report(self.client, report, model))

    async def operation(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        from orderline_connector.writes.registry import OPERATIONS

        if name not in READ_OPERATIONS:
            raise AssertionError(f"operation {name!r} is not on the allowlist")
        op = next(o for o in OPERATIONS if o.name == name)
        if op.writes:  # checked at startup too; never call a write
            raise AssertionError(f"operation {name!r} writes")
        return await self._guard(lambda: op.call(self.client, args))


# ---- pacing and retries ----------------------------------------------------------------
@dataclass
class Pacer:
    """At least `delay` seconds between requests; retries transient failures with
    exponential backoff (2 s, 4 s, 8 s ... capped at 120 s, with jitter)."""

    delay: float
    retries: int
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
    clock: Callable[[], float] = time.monotonic
    requests: int = 0
    _last: float = field(default=-1e9, repr=False)

    async def call(self, what: str, fn: Callable[[], Awaitable[dict[str, Any]]]) -> dict[str, Any]:
        attempt = 0
        while True:
            wait = self.delay - (self.clock() - self._last)
            if wait > 0:
                await self.sleep(wait)
            self.requests += 1
            try:
                return await fn()
            except TransientError as exc:
                attempt += 1
                if attempt > self.retries:
                    raise
                backoff = min(120.0, 2.0**attempt) * (1 + random.random() / 4)
                log.warning("%s: %s; retry %d in %.0fs", what, exc, attempt, backoff)
                await self.sleep(backoff)
            finally:
                self._last = self.clock()


# ---- the snapshot directory ------------------------------------------------------------
_UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


def file_key(key: str) -> str:
    """A file name for a record key. Keys with other characters (board part numbers have
    spaces) get a short hash so two keys never share a file."""
    safe = _UNSAFE.sub("_", key)
    if safe != key:
        safe += "~" + hashlib.sha1(key.encode()).hexdigest()[:8]
    return safe


class Store:
    """`<root>/<stage>/<key>.json`, written atomically. A record saved with
    `complete=False` (a part of it failed) is read again on the next run."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def path(self, stage: str, key: str) -> Path:
        return self.root / stage / f"{file_key(key)}.json"

    def read(self, stage: str, key: str) -> dict[str, Any] | None:
        p = self.path(stage, key)
        return json.loads(p.read_text()) if p.exists() else None

    def done(self, stage: str, key: str) -> bool:
        record = self.read(stage, key)
        return record is not None and record.get("complete", True)

    def write(self, stage: str, key: str, data: dict[str, Any]) -> None:
        p = self.path(stage, key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1, sort_keys=True, default=str))
        tmp.replace(p)

    def records(self, stage: str) -> list[dict[str, Any]]:
        d = self.root / stage
        return [json.loads(p.read_text()) for p in sorted(d.glob("*.json"))] if d.exists() else []

    def list_rows(self, name: str) -> list[dict[str, Any]]:
        record = self.read("lists", name)
        return list(record["data"]["rows"]) if record else []


# ---- the run ---------------------------------------------------------------------------
@dataclass
class StageResult:
    fetched: int = 0
    skipped: int = 0
    errors: list[dict[str, str]] = field(default_factory=list)


class Extractor:
    def __init__(
        self,
        source: Source,
        store: Store,
        pacer: Pacer,
        *,
        since: date,
        today: date,
        calendar_years: list[int],
        refresh: bool = False,
        limit: int | None = None,
    ) -> None:
        self.source = source
        self.store = store
        self.pacer = pacer
        self.since = since
        self.today = today
        self.calendar_years = calendar_years
        self.refresh = refresh
        self.limit = limit
        self.results: dict[str, StageResult] = {}

    # One record: skip it if it is on disk, else read it and save it.
    async def _record(
        self,
        stage: str,
        key: str,
        read: Callable[[], Awaitable[dict[str, Any]]],
    ) -> None:
        result = self.results[stage]
        if not self.refresh and self.store.done(stage, key):
            result.skipped += 1
            return
        if self.limit is not None and result.fetched >= self.limit:
            return
        try:
            data = await read()
        except (PermanentError, TransientError) as exc:
            log.warning("%s %s: %s", stage, key, exc)
            result.errors.append({"key": key, "error": str(exc)})
            self._log_error(stage, key, str(exc))
            return
        complete = data.pop("_complete", True)
        self.store.write(
            stage,
            key,
            {
                "key": key,
                "fetched_at": datetime.now(UTC).isoformat(),
                "complete": complete,
                "data": data,
            },
        )
        result.fetched += 1

    def _log_error(self, stage: str, key: str, error: str) -> None:
        p = self.store.root / "errors.jsonl"
        with p.open("a") as f:
            entry = {"at": datetime.now(UTC).isoformat(), "stage": stage, "key": key}
            f.write(json.dumps({**entry, "error": error}) + "\n")

    def _op(self, name: str, args: dict[str, Any]) -> Callable[[], Awaitable[dict[str, Any]]]:
        what = f"{name}({', '.join(f'{k}={v}' for k, v in args.items())})"
        return lambda: self.pacer.call(what, lambda: self.source.operation(name, args))

    async def _optional(self, name: str, args: dict[str, Any]) -> tuple[Any, bool, str]:
        """A secondary read inside a record: (data, complete, error). A record whose
        secondary read failed transiently is saved incomplete and read again next run."""
        try:
            return await self._op(name, args)(), True, ""
        except PermanentError as exc:
            return None, True, str(exc)
        except TransientError as exc:
            return None, False, str(exc)

    # ---- stages ------------------------------------------------------------------------
    async def reference(self) -> None:
        for table in self.source.reference_tables():
            await self._record("reference", table, self._op("reference_data", {"table": table}))

    async def lists(self) -> None:
        fill = {"{since}": self.since.isoformat(), "{today}": self.today.isoformat()}
        for name, key, params in LISTS:
            p = {k: fill.get(v, v) if isinstance(v, str) else v for k, v in params.items()}
            await self._record(
                "lists",
                name,
                lambda key=key, p=p: self.pacer.call(key, lambda: self.source.enquiry(key, p)),
            )
            record = self.store.read("lists", name)
            if record and record["data"].get("truncated"):
                self.results["lists"].errors.append({"key": name, "error": "truncated"})

    async def reports(self) -> None:
        for name, key, params in REPORT_RUNS:
            await self._record(
                "reports",
                name,
                lambda key=key, p=params: self.pacer.call(key, lambda: self.source.report(key, p)),
            )

    async def _each(self, stage: str, op: str, arg: str, keys: Iterable[str]) -> None:
        for key in unique(keys):
            await self._record(stage, key, self._op(op, {arg: key}))

    async def customers(self) -> None:
        codes = (r["code"] for r in self.store.list_rows("customers"))
        await self._each("customers", "get_customer", "code", codes)

    async def prospects(self) -> None:
        codes = (r["code"] for r in self.store.list_rows("prospects"))
        await self._each("prospects", "get_prospect", "code", codes)

    async def suppliers(self) -> None:
        codes = (r["code"] for r in self.store.list_rows("suppliers"))
        await self._each("suppliers", "get_supplier", "code", codes)

    async def specs(self) -> None:
        refs = unique(r["spec_ref"] for r in self.store.list_rows("specifications"))
        for ref in refs:

            async def read(ref: str = ref) -> dict[str, Any]:
                spec = await self._op("get_spec", {"spec_ref": ref})()
                version = spec.get("version") or 1
                prices, ok1, e1 = await self._optional(
                    "spec_prices", {"spec_ref": ref, "version": version}
                )
                notes, ok2, e2 = await self._optional(
                    "get_spec_notes", {"spec_ref": ref, "version": version}
                )
                errors = {k: v for k, v in (("prices", e1), ("notes", e2)) if v}
                return {
                    "spec": spec,
                    "prices": prices,
                    "notes": notes,
                    "errors": errors,
                    "_complete": ok1 and ok2,
                }

            await self._record("specs", ref, read)

    def _order_numbers(self) -> list[str]:
        numbers = [r.get("sales_order") for r in self.store.list_rows("orders-by-date")]
        for name in ("invoices", "despatch-history", "invoices-not-updated"):
            numbers += [r.get("sales_order") for r in self.store.list_rows(name)]
        numbers += [r.get("sales_order") for r in self.store.list_rows("po-order-book")]
        return [n for n in unique(numbers) if n and n.strip("0")]

    async def sales_orders(self) -> None:
        await self._each("sales_orders", "get_sales_order", "sales_order", self._order_numbers())

    def _order_lines(self) -> list[dict[str, Any]]:
        lines = []
        for record in self.store.records("sales_orders"):
            order = record["data"]
            for line in order.get("lines", []):
                lines.append(
                    {**line, "sales_order": order["sales_order"], "n": len(order["lines"])}
                )
        return lines

    async def jobs(self) -> None:
        """A line's job is usually numbered as the order (one-line orders) or order + line
        (`30014602`). Both are tried; the job must be for the line's spec."""
        for line in self._order_lines():
            if str(line.get("routing", "")).strip().upper() == "BOUGHT IN":
                continue
            so, n = line["sales_order"], int(line["line"])
            if n != 1:
                candidates = [f"{so}{n:02d}"]
            elif line["n"] == 1:
                candidates = [so, f"{so}01"]
            else:
                candidates = [f"{so}01", so]

            async def read(
                so: str = so, n: int = n, candidates: list[str] = candidates, line: dict = line
            ) -> dict[str, Any]:
                tried = []
                complete = True
                for wo in candidates:
                    job, ok, error = await self._optional("get_job", {"works_order": wo})
                    complete = complete and ok
                    tried.append({"works_order": wo, "error": error})
                    if job and job.get("spec_ref") == line.get("spec_ref"):
                        return {"sales_order": so, "line": n, "job": job, "tried": tried}
                return {
                    "sales_order": so,
                    "line": n,
                    "job": None,
                    "tried": tried,
                    "_complete": complete,
                }

            await self._record("jobs", f"{so}-{n}", read)

    async def despatches(self) -> None:
        for line in self._order_lines():
            if not line.get("despatched_qty"):
                continue
            so, n = line["sales_order"], int(line["line"])
            await self._record(
                "despatches",
                f"{so}-{n}",
                self._op("get_despatches", {"sales_order": so, "line": str(n)}),
            )

    async def purchase_orders(self) -> None:
        pos = (r.get("purchase_order") for r in self.store.list_rows("po-order-book"))
        await self._each("purchase_orders", "get_purchase_order", "purchase_order", pos)

    async def stock(self) -> None:
        parts: list[tuple[str, str]] = []
        for row in self.store.list_rows("stock"):
            if (row.get("stock") or 0) != 0 and row.get("part_no"):
                kind = "board" if row.get("kind") == "material" else "finished"
                parts.append((kind, row["part_no"]))
        for row in self.store.list_rows("stock-board"):
            if (row.get("stock") or 0) != 0 and row.get("part_no"):
                parts.append(("board", row["part_no"]))
        for kind, part_no in unique(parts):
            await self._record(
                "stock",
                f"{kind}-{part_no}",
                self._op("get_stock_pallets", {"part_no": part_no, "kind": kind, "movements": 0}),
            )

    async def invoices(self) -> None:
        numbers = [r.get("invoice_no") for r in self.store.list_rows("invoices")]
        for name in ("invoices-awaiting-printing", "invoices-not-updated"):
            numbers += [r.get("invoice_no") for r in self.store.list_rows(name)]
        credit_notes = [r.get("invoice_no") for r in self.store.list_rows("credit-notes")]
        todo = [(n, False) for n in unique(numbers) if n] + [
            (n, True) for n in unique(credit_notes) if n
        ]
        for number, credit in todo:

            async def read(number: str = number, credit: bool = credit) -> dict[str, Any]:
                invoice = await self._op(
                    "get_invoice", {"invoice_no": number, "credit_note": credit}
                )()
                # Only printed invoices open on the status screen; others fail there.
                status, ok, error = await self._optional(
                    "get_invoice_status", {"invoice_no": number}
                )
                return {
                    "invoice": invoice,
                    "status": status,
                    "errors": {"status": error} if error else {},
                    "_complete": ok,
                }

            await self._record("invoices", f"{'C' if credit else ''}{number}", read)

    async def calendars(self) -> None:
        for row in self.store.list_rows("machines"):
            for year in self.calendar_years:
                machine = row["code"]
                await self._record(
                    "calendars",
                    f"{machine}-{year}",
                    self._op("get_production_calendar", {"machine": machine, "year": year}),
                )

    async def run(self, stages: list[str]) -> None:
        manifest = self._read_manifest()
        for stage in stages:
            started = datetime.now(UTC).isoformat()
            self.results[stage] = StageResult()
            log.info("stage %s", stage)
            await getattr(self, stage)()
            r = self.results[stage]
            log.info(
                "stage %s: %d read, %d already on disk, %d errors",
                stage,
                r.fetched,
                r.skipped,
                len(r.errors),
            )
            manifest["stages"][stage] = {
                "started_at": started,
                "finished_at": datetime.now(UTC).isoformat(),
                "records": len(self.store.records(stage)),
                "fetched": r.fetched,
                "skipped_existing": r.skipped,
                "errors": r.errors,
                "limited": self.limit is not None,
            }
            manifest["requests"] = manifest.get("requests", 0) + self.pacer.requests
            self.pacer.requests = 0
            self._write_manifest(manifest)

    def _read_manifest(self) -> dict[str, Any]:
        p = self.store.root / "manifest.json"
        if p.exists():
            manifest = json.loads(p.read_text())
            if manifest.get("format") != FORMAT:
                raise SystemExit(f"{p} is not an OrderlineBOX snapshot")
            return manifest
        return {
            "format": FORMAT,
            "version": FORMAT_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "since": self.since.isoformat(),
            "stages": {},
        }

    def _write_manifest(self, manifest: dict[str, Any]) -> None:
        manifest["updated_at"] = datetime.now(UTC).isoformat()
        manifest["complete"] = all(s in manifest["stages"] for s in STAGES) and not any(
            s.get("limited") for s in manifest["stages"].values()
        )
        self.store.root.mkdir(parents=True, exist_ok=True)
        tmp = self.store.root / "manifest.tmp"
        tmp.write_text(json.dumps(manifest, indent=1, sort_keys=True))
        tmp.replace(self.store.root / "manifest.json")


def unique(items: Iterable[Any]) -> list[Any]:
    out = []
    seen = set()
    for item in items:
        if item is None:
            continue
        item = item.strip() if isinstance(item, str) else item
        if item in seen or item == "":
            continue
        seen.add(item)
        out.append(item)
    return out


# ---- command line ----------------------------------------------------------------------
def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--out", required=True, type=Path, help="snapshot directory (outside the repo)")
    p.add_argument(
        "--only",
        action="append",
        choices=STAGES,
        metavar="STAGE",
        help=f"run only these stages (repeatable): {', '.join(STAGES)}",
    )
    p.add_argument("--refresh", action="store_true", help="read records again even if saved")
    p.add_argument("--delay", type=float, default=0.4, help="seconds between requests (0.4)")
    p.add_argument("--retries", type=int, default=5, help="retries per request on failures (5)")
    p.add_argument("--limit", type=int, help="at most N new records per stage (smoke test)")
    p.add_argument(
        "--since",
        type=date.fromisoformat,
        default=date(2020, 1, 1),
        help="earliest order / PO / despatch date to list (2020-01-01)",
    )
    p.add_argument(
        "--calendar-year",
        type=int,
        action="append",
        dest="calendar_years",
        help="production calendar years to read (default: this year and next)",
    )
    p.add_argument(
        "--env-file",
        type=Path,
        help="the connector's .env (default: the .env of the connector checkout in use)",
    )
    p.add_argument("-v", "--verbose", action="store_true")
    return p


def _connector_env_file() -> Path | None:
    import orderline_connector

    # src/orderline_connector/__init__.py -> the checkout's root
    candidate = Path(orderline_connector.__file__).resolve().parents[2] / ".env"
    return candidate if candidate.exists() else None


def _refuse_repo_dir(out: Path) -> None:
    """The snapshot holds live business data; it must not land in a git checkout."""
    for parent in [out.resolve(), *out.resolve().parents]:
        if (parent / ".git").exists():
            raise SystemExit(
                f"{out} is inside the git checkout {parent}; write the snapshot outside any "
                "repository (e.g. ~/orderline-export/<date>)"
            )


async def _main(args: argparse.Namespace) -> None:
    check_read_only()
    _refuse_repo_dir(args.out)
    args.out.mkdir(parents=True, exist_ok=True)
    today = date.today()
    source = ConnectorSource(args.env_file or _connector_env_file())
    try:
        extractor = Extractor(
            source,
            Store(args.out),
            Pacer(delay=args.delay, retries=args.retries),
            since=args.since,
            today=today,
            calendar_years=args.calendar_years or [today.year, today.year + 1],
            refresh=args.refresh,
            limit=args.limit,
        )
        await extractor.run(list(args.only or STAGES))
    finally:
        await source.aclose()
    manifest = json.loads((args.out / "manifest.json").read_text())
    print(
        json.dumps(
            {
                s: {k: v for k, v in r.items() if k != "errors"} | {"errors": len(r["errors"])}
                for s, r in manifest["stages"].items()
            },
            indent=1,
        )
    )
    print(f"snapshot: {args.out} (complete: {manifest['complete']})")


def main() -> None:
    args = _parser().parse_args()
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    asyncio.run(_main(args))


if __name__ == "__main__":
    sys.exit(main())
