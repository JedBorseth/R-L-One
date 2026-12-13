"""Copy everything OrderlineBOX can show out of it into a snapshot directory, read-only.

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

The snapshot is the archive: every list, report and record the connector can read, whether
or not RL One imports it yet. ``pnpm import:orderline`` loads what RL One has tables for, and
``archive.py`` (or ``--archive``) loads all of it into one SQLite file; see
docs/orderline-migration.md.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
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

# Exit codes, so a service manager restarts the script after a crash but not when a restart
# cannot help (systemd: RestartPreventExitStatus=2 3).
EXIT_REFUSED = 2  # a check refused the run (a write on the allowlist, a path in a repo...)
EXIT_LOGIN = 3  # OrderlineBOX refused the login: retrying could lock the account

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
        "get_spec_records",
        "get_sales_order",
        "get_job",
        "get_operation_bookings",
        "get_despatches",
        "list_trips",
        "get_trip",
        "get_purchase_order",
        "get_stock_pallets",
        "get_invoice",
        "get_invoice_status",
        "get_production_calendar",
        "get_quality_report",
        "customer_quote_requests",
        "customer_order_requests",
        "list_runs",
    }
)
# Registered as reads but they print or render a document, which OrderlineBOX may record
# (e.g. "job sheet printed"). Never called, even if they show up in READ_OPERATIONS.
NEVER = frozenset({"pallet_labels", "job_sheet", "despatch_note", "quote_document"})

# OrderlineBOX keeps two-digit years: it reads 2099 as 1999 and rejects the range
# ("INVALID DATE RANGE"), so the far future must stay below 2050.
FAR_FUTURE = "2049-12-31"

# (snapshot name, enquiry key, params). `{since}` / `{today}` are filled in at run time.
# A list whose params hold `{from}` / `{to}` is read one calendar year at a time from
# --since (the last year runs to FAR_FUTURE) and saved as one list, so no read is long
# enough to hit the page cap.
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
    (
        "crm-tasks-outstanding",
        "crm-tasks",
        {"status": "outstanding", "due_by": FAR_FUTURE},
    ),
    ("crm-tasks-complete", "crm-tasks", {"status": "complete", "due_by": FAR_FUTURE}),
    ("invoices", "invoices", {}),
    ("credit-notes", "invoices", {"credit_notes": True}),
    ("invoices-awaiting-printing", "invoices-awaiting-printing", {}),
    ("invoices-not-updated", "invoices-not-updated", {}),
    ("orders-by-date", "orders-by-date", {"date_from": "{from}", "date_to": "{to}"}),
    (
        "po-order-book",
        "po-order-book",
        {"date_from": "{from}", "date_to": "{to}", "category": "all"},
    ),
    (
        "despatch-history",
        "despatch-history",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    # Kept in the archive; RL One does not import these yet.
    ("samples", "samples", {}),
    ("quality-reports", "quality-reports", {}),
    ("specs-awaiting-approval", "specs-awaiting-approval", {}),
    ("outstanding-job-sheets", "outstanding-job-sheets", {"due_by": FAR_FUTURE}),
    ("job-status-wip", "job-status", {"due_by": FAR_FUTURE, "job_type": "wip"}),
    (
        "job-status-uncompleted",
        "job-status",
        {"due_by": FAR_FUTURE, "job_type": "uncompleted"},
    ),
    (
        "job-status-unprinted",
        "job-status",
        {"due_by": FAR_FUTURE, "job_type": "unprinted"},
    ),
    ("production-plan", "production-plan", {"due_from": "{from}", "due_to": "{to}"}),
    (
        "delivery-requirements",
        "delivery-requirements",
        {"due_from": "{from}", "due_to": "{to}", "report": "all"},
    ),
    (
        "delivery-schedule",
        "delivery-schedule",
        {"due_from": "{from}", "due_to": "{to}"},
    ),
    ("delivery-schedule-by-day", "delivery-schedule-by-day", {}),
    (
        "collection-schedule",
        "collection-schedule",
        {
            "due_from": "{from}",
            "due_to": "{to}",
            "statuses": ["on_order", "ready", "collected", "late"],
        },
    ),
    (
        "board-shortages",
        "board-shortages",
        # Not FAR_FUTURE: this screen refuses dates past the accounting calendar.
        {"date_from": "{today}", "date_to": "{next_year_end}"},
    ),
    ("employee-kpi", "employee-kpi", {"date_from": "{from}", "date_to": "{to}"}),
    ("works-order-plan", "works-order-plan", {}),
    ("machine-plan", "machine-plan", {}),
)
# Enquiries read once per customer, supplier or machine (stage `account_history`). They
# list every order and purchase order whatever its date, so history older than --since
# is still found.
PER_ACCOUNT = (
    ("orders-by-customer", "customers", "customer"),
    ("order-history-by-spec", "customers", "customer"),
    ("purchase-orders-by-supplier", "suppliers", "supplier"),
    ("machine-jobs", "machines", "machine"),
    ("machine-work-to", "machines", "machine"),
)
ENQUIRIES = frozenset([key for _, key, _ in LISTS] + [key for key, _, _ in PER_ACCOUNT])

# Report and export screens (vetted read-only by the connector: Print/Export only spools a
# file on the OrderlineBOX server). CSV where the report has it, else the PDF.
# (snapshot name, report key, params), each run once. `reports` holds what RL One imports;
# `other_reports` the rest, for the archive.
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
OTHER_REPORTS: tuple[tuple[str, str, dict[str, Any]], ...] = (
    ("export-marketing-contacts", "export-marketing-contacts", {}),
    ("spec-price-list", "spec-price-list", {"status": "all"}),
    (
        "spec-price-list-special",
        "spec-price-list",
        {"status": "all", "special_prices": True},
    ),
    ("stock-product-prices", "stock-product-prices", {}),
    ("finished-stock-valuation-board-cost", "finished-stock-valuation", {}),
    (
        "finished-stock-valuation-total-cost",
        "finished-stock-valuation",
        {"value_using": "total_cost"},
    ),
    (
        "finished-stock-valuation-selling-price",
        "finished-stock-valuation",
        {"value_using": "selling_price"},
    ),
    ("material-stock-valuation", "material-stock-valuation", {"detailed": True}),
    ("material-wip-valuation", "material-wip-valuation", {}),
    ("minimum-stock", "minimum-stock", {}),
    ("customer-stock-retention", "customer-stock-retention", {}),
    ("customer-location-stock", "customer-location-stock", {}),
    ("customer-stock-status", "customer-stock-status", {"order_detail": True}),
    ("customer-status", "customer-status", {}),
    ("outstanding-orders", "outstanding-orders", {}),
    (
        "outstanding-orders-by-customer",
        "outstanding-orders-by-customer",
        {"show": "value"},
    ),
    ("outstanding-purchase-orders", "outstanding-purchase-orders", {}),
    ("unallocated-purchase-receipts", "unallocated-purchase-receipts", {}),
)
# Reports over a period, run once per calendar year from --since (stage `history_reports`,
# key `<name>-<year>`). `{from}`/`{to}` are the year's first and last day, `{year}` the year
# as a number, `{year_text}` as text and `{fy_text}` as OrderlineBOX's accounting year
# code (2026 -> '2627').
HISTORY_REPORTS: tuple[tuple[str, str, dict[str, Any]], ...] = (
    ("export-invoices", "export-invoices", {"date_from": "{from}", "date_to": "{to}"}),
    ("order-intake", "order-intake", {"date_from": "{from}", "date_to": "{to}"}),
    ("markup-analysis", "markup-analysis", {"date_from": "{from}", "date_to": "{to}"}),
    (
        "invoice-analysis",
        "invoice-analysis",
        {"date_from": "{from}", "date_to": "{to}", "summary_only": False},
    ),
    (
        "gross-profit",
        "gross-profit",
        {"date_from": "{from}", "date_to": "{to}", "sequence": "invoice"},
    ),
    (
        "customer-sales-volume",
        "customer-sales-volume",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    ("sales-valuation-sales", "sales-valuation", {"year": "{year}", "report": "sales"}),
    ("sales-valuation-cost", "sales-valuation", {"year": "{year}", "report": "cost"}),
    (
        "sales-valuation-margin",
        "sales-valuation",
        {"year": "{year}", "report": "margin"},
    ),
    (
        "sales-by-product-value",
        "sales-by-product",
        {"year": "{fy_text}", "detail": "value"},
    ),
    (
        "sales-by-product-volume",
        "sales-by-product",
        {"year": "{fy_text}", "detail": "volume"},
    ),
    ("valuation-by-rep", "valuation-by-rep", {"year": "{fy_text}"}),
    (
        "quote-conversion",
        "quote-conversion",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "purchase-orders-by-supplier",
        "purchase-orders-by-supplier",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "board-receipts-by-grade",
        "board-receipts-by-grade",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "supplier-returns",
        "supplier-returns",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "outstanding-supplier-quotes",
        "outstanding-supplier-quotes",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "supplier-performance",
        "supplier-performance",
        {"due_from": "{from}", "due_to": "{to}"},
    ),
    (
        "production-valuation",
        "production-valuation",
        {"date_from": "{from}", "date_to": "{to}", "analyse_by": "works_order"},
    ),
    (
        "production-report",
        "production-report",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    ("downtime", "downtime", {"date_from": "{from}", "date_to": "{to}"}),
    (
        "material-conversion-efficiency",
        "material-conversion-efficiency",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "production-efficiency",
        "production-efficiency",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "weight-despatched",
        "weight-despatched",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
    (
        "board-volume-despatched",
        "board-volume-despatched",
        {"date_from": "{from}", "date_to": "{to}"},
    ),
)
REPORTS = frozenset(key for _, key, _ in REPORT_RUNS + OTHER_REPORTS + HISTORY_REPORTS)
MAX_PAGES = 500
MAX_ROWS = 50_000
STOCK_MOVEMENTS = 100  # the most stock audit entries get_stock_pallets returns

# In order: the bulk reads first (a few hundred requests that hold most of the data), then
# one request per record. Stages after `calendars` only feed the archive.
STAGES = (
    "reference",
    "lists",
    "reports",
    "other_reports",
    "history_reports",
    "customers",
    "prospects",
    "suppliers",
    "account_history",
    "sales_orders",
    # After the orders: their lines name old specs no list shows.
    "specs",
    "jobs",
    "despatches",
    "purchase_orders",
    "stock",
    "invoices",
    "calendars",
    "trips",
    "quality",
    "live",
    "stock_history",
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
    problems += [f"operation {name!r} prints" for name in sorted(READ_OPERATIONS & NEVER)]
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
        return jsonable(result)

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
        fields = report.params.model_fields
        extra: dict[str, Any] = {}
        if "format" in fields:
            extra["format"] = "csv" if "csv" in report.formats else "pdf"
        if "max_rows" in fields:
            extra["max_rows"] = MAX_ROWS
        model = report.params.model_validate({**extra, **params})
        return await self._guard(lambda: run_report(self.client, report, model))

    async def operation(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        from orderline_connector.writes.registry import OPERATIONS

        if name not in READ_OPERATIONS or name in NEVER:
            raise AssertionError(f"operation {name!r} is not on the allowlist")
        op = next(o for o in OPERATIONS if o.name == name)
        if op.writes:  # checked at startup too; never call a write
            raise AssertionError(f"operation {name!r} writes")
        return await self._guard(lambda: op.call(self.client, args))


def jsonable(result: Any) -> dict[str, Any]:
    """A connector result as plain JSON. A PDF (reports that only print) is kept whole,
    base64-encoded; archive.py stores it as a file."""
    pdf = getattr(result, "pdf", None)
    if isinstance(pdf, bytes):
        return {
            "filename": result.filename,
            "summary": getattr(result, "summary", ""),
            "pdf_base64": base64.b64encode(pdf).decode("ascii"),
        }
    return result.model_dump(mode="json")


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

    def list_rows(self, name: str, stage: str = "lists") -> list[dict[str, Any]]:
        record = self.read(stage, name)
        return list(record["data"].get("rows") or []) if record else []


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
    def _years(self) -> list[tuple[int, str, str]]:
        """(year, first day, last day) from --since to this year; the last runs to
        FAR_FUTURE so lists by due date take in what is planned ahead."""
        out = []
        for year in range(self.since.year, self.today.year + 1):
            first = max(self.since, date(year, 1, 1)).isoformat()
            last = FAR_FUTURE if year == self.today.year else f"{year}-12-31"
            out.append((year, first, last))
        return out

    def _fill(self, params: dict[str, Any], **values: Any) -> dict[str, Any]:
        fill = {
            "{since}": self.since.isoformat(),
            "{today}": self.today.isoformat(),
            "{next_year_end}": f"{self.today.year + 1}-12-31",
        }
        fill.update({f"{{{k}}}": v for k, v in values.items()})
        return {k: fill.get(v, v) if isinstance(v, str) else v for k, v in params.items()}

    def _enquiry(self, key: str, params: dict[str, Any]) -> Callable[[], Awaitable[Any]]:
        return lambda: self.pacer.call(key, lambda: self.source.enquiry(key, params))

    def _report(self, key: str, params: dict[str, Any]) -> Callable[[], Awaitable[Any]]:
        return lambda: self.pacer.call(key, lambda: self.source.report(key, params))

    def _flag_truncated(self, stage: str, name: str) -> None:
        record = self.store.read(stage, name)
        if record and record["data"].get("truncated"):
            self.results[stage].errors.append({"key": name, "error": "truncated"})
            self._log_error(stage, name, "truncated: the screen or report has more rows")

    async def reference(self) -> None:
        for table in self.source.reference_tables():
            await self._record("reference", table, self._op("reference_data", {"table": table}))

    async def lists(self) -> None:
        for name, key, params in LISTS:
            if "{from}" in params.values():

                async def read(key: str = key, params: dict[str, Any] = params) -> dict[str, Any]:
                    merged: dict[str, Any] = {}
                    chunks = []
                    for _, first, last in self._years():
                        part = await self._enquiry(
                            key, self._fill(params, to=last, **{"from": first})
                        )()
                        merged = merged or {k: v for k, v in part.items() if k != "rows"}
                        merged.setdefault("rows", []).extend(part.get("rows") or [])
                        merged["truncated"] = bool(merged.get("truncated") or part.get("truncated"))
                        chunks.append(
                            {
                                "from": first,
                                "to": last,
                                "rows": len(part.get("rows") or []),
                                "truncated": bool(part.get("truncated")),
                            }
                        )
                    merged["row_count"] = len(merged.get("rows", []))
                    merged["chunks"] = chunks
                    return merged

                await self._record("lists", name, read)
            else:
                await self._record("lists", name, self._enquiry(key, self._fill(params)))
            self._flag_truncated("lists", name)

    async def reports(self) -> None:
        for name, key, params in REPORT_RUNS:
            await self._record("reports", name, self._report(key, self._fill(params)))
            self._flag_truncated("reports", name)

    async def other_reports(self) -> None:
        for name, key, params in OTHER_REPORTS:
            await self._record("other_reports", name, self._report(key, self._fill(params)))
            self._flag_truncated("other_reports", name)

    async def history_reports(self) -> None:
        for name, key, params in HISTORY_REPORTS:
            for year, first, _ in self._years():
                last = min(date(year, 12, 31), self.today).isoformat()
                filled = self._fill(
                    params,
                    to=last,
                    year=year,
                    year_text=str(year),
                    fy_text=f"{year % 100:02d}{(year + 1) % 100:02d}",
                    **{"from": first},
                )
                await self._record("history_reports", f"{name}-{year}", self._report(key, filled))
                self._flag_truncated("history_reports", f"{name}-{year}")

    async def _each(self, stage: str, op: str, arg: str, keys: Iterable[str]) -> None:
        for key in unique(keys):
            await self._record(stage, key, self._op(op, {arg: key}))

    def _codes(self, list_name: str) -> list[str]:
        return unique(r.get("code") for r in self.store.list_rows(list_name))

    async def customers(self) -> None:
        await self._each("customers", "get_customer", "code", self._codes("customers"))

    async def prospects(self) -> None:
        await self._each("prospects", "get_prospect", "code", self._codes("prospects"))

    async def suppliers(self) -> None:
        await self._each("suppliers", "get_supplier", "code", self._codes("suppliers"))

    async def account_history(self) -> None:
        for key, list_name, arg in PER_ACCOUNT:
            for code in self._codes(list_name):
                name = f"{key}_{code}"
                await self._record("account_history", name, self._enquiry(key, {arg: code}))
                self._flag_truncated("account_history", name)

    def _history_rows(self, *keys: str) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for record in self.store.records("account_history"):
            if record["key"].split("_", 1)[0] in keys:
                rows += record["data"].get("rows") or []
        return rows

    def _spec_refs(self) -> list[str]:
        refs = [r.get("spec_ref") for r in self.store.list_rows("specifications")]
        refs += [r.get("spec_ref") for r in self.store.list_rows("samples")]
        # Specs only named elsewhere (old specs still on order lines or holding board stock).
        refs += [line.get("spec_ref") for line in self._order_lines()]
        refs += [
            str(r.get("spec_ref") or "").split(".")[0]
            for r in self.store.list_rows("material-stock", stage="reports")
        ]
        return [r for r in unique(refs) if r and str(r).strip("0")]

    async def specs(self) -> None:
        for ref in self._spec_refs():

            async def read(ref: str = ref) -> dict[str, Any]:
                spec = await self._op("get_spec", {"spec_ref": ref})()
                version = spec.get("version") or 1
                prices, ok1, e1 = await self._optional(
                    "spec_prices", {"spec_ref": ref, "version": version}
                )
                notes, ok2, e2 = await self._optional(
                    "get_spec_notes", {"spec_ref": ref, "version": version}
                )
                records, ok3, e3 = await self._optional(
                    "get_spec_records", {"spec_ref": ref, "version": version}
                )
                errors = {k: v for k, v in (("prices", e1), ("notes", e2), ("records", e3)) if v}
                complete = ok1 and ok2 and ok3
                # Earlier versions: their prices and notes (get_spec reads only the latest).
                history: dict[str, Any] = {}
                for row in (records or {}).get("versions") or []:
                    v = row.get("version")
                    if not v or v == version or str(v) in history:
                        continue
                    old_prices, ok4, e4 = await self._optional(
                        "spec_prices", {"spec_ref": ref, "version": v}
                    )
                    old_notes, ok5, e5 = await self._optional(
                        "get_spec_notes", {"spec_ref": ref, "version": v}
                    )
                    history[str(v)] = {
                        "prices": old_prices,
                        "notes": old_notes,
                        "errors": {k: e for k, e in (("prices", e4), ("notes", e5)) if e},
                    }
                    complete = complete and ok4 and ok5
                return {
                    "spec": spec,
                    "prices": prices,
                    "notes": notes,
                    "records": records,
                    "versions": history,
                    "errors": errors,
                    "_complete": complete,
                }

            await self._record("specs", ref, read)

    def _order_numbers(self) -> list[str]:
        numbers = [r.get("sales_order") for r in self.store.list_rows("orders-by-date")]
        for name in (
            "invoices",
            "despatch-history",
            "invoices-not-updated",
            "po-order-book",
        ):
            numbers += [r.get("sales_order") for r in self.store.list_rows(name)]
        numbers += [
            r.get("sales_order")
            for r in self._history_rows(
                "orders-by-customer", "order-history-by-spec", "purchase-orders-by-supplier"
            )
        ]
        # Works orders on the machine lists carry the sales order as `order_item` 'ORDER/LINE'.
        numbers += [
            str(r.get("order_item") or "").split("/")[0]
            for r in self._history_rows("machine-jobs", "machine-work-to")
        ]
        return [n for n in unique(numbers) if n and n.strip("0")]

    async def sales_orders(self) -> None:
        await self._each("sales_orders", "get_sales_order", "sales_order", self._order_numbers())

    def _order_lines(self) -> list[dict[str, Any]]:
        lines = []
        for record in self.store.records("sales_orders"):
            order = record["data"]
            for line in order.get("lines", []):
                lines.append(
                    {
                        **line,
                        "sales_order": order["sales_order"],
                        "n": len(order["lines"]),
                    }
                )
        return lines

    async def _bookings(self, job: dict[str, Any]) -> tuple[list[Any], bool, dict[str, str]]:
        """Every booking on each of the job's operations that has any."""
        bookings, complete, errors = [], True, {}
        for op in job.get("operations") or []:
            if not (op.get("booked_qty") or str(op.get("last_booked") or "").strip()):
                continue
            seq = str(op.get("sequence"))
            data, ok, error = await self._optional(
                "get_operation_bookings",
                {"works_order": job["works_order"], "operation": seq},
            )
            complete = complete and ok
            if data is not None:
                bookings.append(data)
            if error:
                errors[seq] = error
        return bookings, complete, errors

    async def jobs(self) -> None:
        """A line's job is usually numbered as the order (one-line orders) or order + line
        (`30014602`). Both are tried; the job must be for the line's spec. Each job comes
        with its operations' booking history."""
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
                so: str = so,
                n: int = n,
                candidates: list[str] = candidates,
                line: dict = line,
            ) -> dict[str, Any]:
                tried = []
                complete = True
                for wo in candidates:
                    job, ok, error = await self._optional("get_job", {"works_order": wo})
                    complete = complete and ok
                    tried.append({"works_order": wo, "error": error})
                    if job and job.get("spec_ref") == line.get("spec_ref"):
                        bookings, ok, errors = await self._bookings(job)
                        return {
                            "sales_order": so,
                            "line": n,
                            "job": job,
                            "tried": tried,
                            "bookings": bookings,
                            "errors": errors,
                            "_complete": ok,
                        }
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

    def _po_numbers(self) -> list[str]:
        pos = [r.get("purchase_order") for r in self.store.list_rows("po-order-book")]
        pos += [r.get("purchase_order") for r in self._history_rows("purchase-orders-by-supplier")]
        # Bought-in order lines name the supplier PO raised for them.
        pos += [
            r.get("purchase_order")
            for r in self._history_rows("orders-by-customer", "order-history-by-spec")
        ]
        return [n for n in unique(pos) if n and str(n).strip("0")]

    async def purchase_orders(self) -> None:
        await self._each(
            "purchase_orders", "get_purchase_order", "purchase_order", self._po_numbers()
        )

    def _stock_parts(self, *, in_stock: bool) -> list[tuple[str, str]]:
        parts: list[tuple[str, str]] = []
        for name in ("stock", "stock-board"):
            for row in self.store.list_rows(name):
                if not row.get("part_no") or ((row.get("stock") or 0) != 0) != in_stock:
                    continue
                board = name == "stock-board" or row.get("kind") == "material"
                parts.append(("board" if board else "finished", row["part_no"]))
        return unique(parts)

    async def _pallets(self, stage: str, parts: list[tuple[str, str]]) -> None:
        for kind, part_no in parts:
            await self._record(
                stage,
                f"{kind}-{part_no}",
                self._op(
                    "get_stock_pallets",
                    {"part_no": part_no, "kind": kind, "movements": STOCK_MOVEMENTS},
                ),
            )

    async def stock(self) -> None:
        await self._pallets("stock", self._stock_parts(in_stock=True))

    async def stock_history(self) -> None:
        """Parts with no stock now: their latest stock movements, for the archive."""
        await self._pallets("stock_history", self._stock_parts(in_stock=False))

    def _invoice_numbers(self) -> list[tuple[str, bool]]:
        """(number, is a credit note)."""
        numbers = [r.get("invoice_no") for r in self.store.list_rows("invoices")]
        for name in ("invoices-awaiting-printing", "invoices-not-updated"):
            numbers += [r.get("invoice_no") for r in self.store.list_rows(name)]
        credit_notes = [r.get("invoice_no") for r in self.store.list_rows("credit-notes")]
        return [(n, False) for n in unique(numbers) if n] + [
            (n, True) for n in unique(credit_notes) if n
        ]

    async def invoices(self) -> None:
        for number, credit in self._invoice_numbers():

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
        for machine in self._codes("machines"):
            for year in self.calendar_years:
                await self._record(
                    "calendars",
                    f"{machine}-{year}",
                    self._op("get_production_calendar", {"machine": machine, "year": year}),
                )

    async def trips(self) -> None:
        for kind in ("delivery", "collection"):
            name = f"list-{kind}"
            args = {
                "kind": kind,
                "status": "all",
                "date_from": self.since.isoformat(),
                "date_to": FAR_FUTURE,
            }
            await self._record("trips", name, self._op("list_trips", args))
            record = self.store.read("trips", name)
            numbers = unique(
                str(t.get("trip")) for t in (record or {"data": {}})["data"].get("trips") or []
            )
            for trip in numbers:
                await self._record(
                    "trips",
                    f"{kind}-{trip}",
                    self._op("get_trip", {"trip": trip, "kind": kind}),
                )

    async def quality(self) -> None:
        numbers = (r.get("report_no") for r in self.store.list_rows("quality-reports"))
        await self._each("quality", "get_quality_report", "report_no", numbers)

    async def live(self) -> None:
        """What is in flight right now: customer portal requests and open machine runs."""
        for key, op in (
            ("quote-requests", "customer_quote_requests"),
            ("order-requests", "customer_order_requests"),
            ("open-runs", "list_runs"),
        ):
            await self._record("live", key, self._op(op, {}))

    def expected(self, stage: str) -> int | None:
        """How many records `stage` will hold once done, from what is on disk now; None
        while the lists it is worked out from have not been read."""
        lists_read = (self.store.root / "lists").exists()
        if stage == "reference":
            return None  # the connector's table list; not known offline
        if stage == "lists":
            return len(LISTS)
        if stage == "reports":
            return len(REPORT_RUNS)
        if stage == "other_reports":
            return len(OTHER_REPORTS)
        if stage == "history_reports":
            return len(HISTORY_REPORTS) * len(self._years())
        if stage == "live":
            return 3
        if not lists_read:
            return None
        if stage in ("customers", "prospects", "suppliers"):
            return len(self._codes(stage))
        if stage == "account_history":
            return sum(len(self._codes(list_name)) for _, list_name, _ in PER_ACCOUNT)
        if stage == "specs":
            return len(self._spec_refs())
        if stage == "sales_orders":
            return len(self._order_numbers())
        if stage in ("jobs", "despatches") and not (self.store.root / "sales_orders").exists():
            return None  # worked out from the orders' lines
        if stage == "jobs":
            return sum(
                1
                for line in self._order_lines()
                if str(line.get("routing", "")).strip().upper() != "BOUGHT IN"
            )
        if stage == "despatches":
            return sum(1 for line in self._order_lines() if line.get("despatched_qty"))
        if stage == "purchase_orders":
            return len(self._po_numbers())
        if stage == "stock":
            return len(self._stock_parts(in_stock=True))
        if stage == "stock_history":
            return len(self._stock_parts(in_stock=False))
        if stage == "invoices":
            return len(self._invoice_numbers())
        if stage == "calendars":
            return len(self._codes("machines")) * len(self.calendar_years)
        if stage == "quality":
            return len(unique(r.get("report_no") for r in self.store.list_rows("quality-reports")))
        if stage == "trips":
            lists = [self.store.read("trips", f"list-{k}") for k in ("delivery", "collection")]
            if None in lists:
                return None
            return 2 + sum(len(r["data"].get("trips") or []) for r in lists if r)
        return None

    async def run(
        self, stages: list[str], after_stage: Callable[[str], None] | None = None
    ) -> None:
        manifest = self._read_manifest()
        for stage in stages:
            started = datetime.now(UTC).isoformat()
            self.results[stage] = StageResult()
            log.info("stage %s", stage)
            manifest["running"] = {"stage": stage, "started_at": started}
            self._write_manifest(manifest)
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
            manifest.pop("running", None)
            self._write_manifest(manifest)
            if after_stage is not None:
                after_stage(stage)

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
        default=date(2010, 1, 1),
        help="first year of the lists and reports read year by year (2010-01-01)",
    )
    p.add_argument(
        "--calendar-year",
        type=int,
        action="append",
        dest="calendar_years",
        help="production calendar years to read (default: --since's year to next year)",
    )
    p.add_argument(
        "--env-file",
        type=Path,
        help="the connector's .env (default: the .env of the connector checkout in use)",
    )
    p.add_argument(
        "--archive",
        type=Path,
        metavar="FILE",
        help="after every stage, load the snapshot into this SQLite file (see archive.py)",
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
    if args.archive:
        _refuse_repo_dir(args.archive)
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
            calendar_years=args.calendar_years or list(range(args.since.year, today.year + 2)),
            refresh=args.refresh,
            limit=args.limit,
        )
        after_stage = None
        if args.archive:
            import archive

            def after_stage(stage: str) -> None:
                counts = archive.load(args.out, args.archive)
                log.info("archive %s: %d records", args.archive, sum(counts.values()))

        await extractor.run(list(args.only or STAGES), after_stage)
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
    if args.archive:
        print(f"archive: {args.archive}")


def main() -> int:
    args = _parser().parse_args()
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    try:
        asyncio.run(_main(args))
    except SystemExit as exc:
        if not isinstance(exc.code, str):
            raise
        log.error("%s", exc.code)
        return EXIT_REFUSED
    except Exception as exc:
        if type(exc).__name__ == "LoginError":
            log.error("OrderlineBOX refused the login (%s); fix the connector's .env", exc)
            return EXIT_LOGIN
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
