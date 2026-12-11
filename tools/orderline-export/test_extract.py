"""Offline tests for extract.py: a fake source stands in for OrderlineBOX, so nothing here
touches the network. Run with the connector's environment, from this directory:

    uv run --project ~/orderlineconnector python -m unittest test_extract
"""

from __future__ import annotations

import asyncio
import json
import logging
import sqlite3
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parent))

import archive
import extract
from extract import Extractor, Pacer, PermanentError, Store, TransientError


class FakeSource:
    """Synthetic ZZ records. `fail` maps a call to a list of exceptions raised before it
    answers (one per attempt)."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, Any]]] = []
        self.fail: dict[str, list[Exception]] = {}

    def reference_tables(self) -> list[str]:
        return ["reps", "units"]

    def _maybe_fail(self, what: str) -> None:
        pending = self.fail.get(what)
        if pending:
            raise pending.pop(0)

    async def enquiry(self, key: str, params: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("enquiry", key, params))
        rows: dict[str, list[dict[str, Any]]] = {
            "customers": [{"code": "ZZC1"}, {"code": "ZZC2"}],
            "suppliers": [{"code": "ZZS1"}],
            "specifications": [{"spec_ref": "200001"}],
            "orders-by-date": [{"sales_order": "300001"}, {"sales_order": "300001"}],
            "po-order-book": [{"purchase_order": "70001", "sales_order": "0"}],
            "machines": [{"code": "ZZM"}],
            "stock": [
                {"part_no": "200001.001", "kind": "finished", "stock": 10},
                {"part_no": "200002.001", "kind": "finished", "stock": 0},
            ],
            "invoices": [{"invoice_no": "500001", "sales_order": "300001"}],
            "quality-reports": [{"report_no": "1"}],
            "samples": [{"spec_ref": "200001", "sample_no": 1}],
            # An order older than --since, found through the customer's own history.
            "orders-by-customer": [{"sales_order": "299001"}] if params.get("customer") else [],
            "purchase-orders-by-supplier": [{"purchase_order": "70002"}],
        }
        return {"enquiry": key, "rows": rows.get(key, []), "truncated": False}

    async def report(self, key: str, params: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("report", key, params))
        if key == "customer-status":  # a report OrderlineBOX only prints
            return {
                "filename": "customer-status.pdf",
                "summary": "",
                "pdf_base64": "JVBERi0=",
            }
        return {
            "report": key,
            "columns": ["code"],
            "rows": [{"code": "ZZC1", "Code": "x"}],
        }

    async def operation(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("operation", name, args))
        self._maybe_fail(f"{name}:{json.dumps(args, sort_keys=True)}")
        if name == "reference_data":
            return {
                "table": args["table"],
                "rows": [{"code": "ZZ1", "description": "ZZ code"}],
            }
        if name == "get_spec":
            return {"spec_ref": args["spec_ref"], "version": 2}
        if name == "get_spec_records":
            return {"versions": [{"version": 1}, {"version": 2}]}
        if name == "list_trips":
            return {"kind": args["kind"], "trips": [{"trip": 7}]}
        if name == "get_sales_order":
            return {
                "sales_order": args["sales_order"],
                "lines": [
                    {
                        "line": 1,
                        "spec_ref": "200001",
                        "despatched_qty": 5,
                        "routing": "JLP",
                    },
                    {
                        "line": 2,
                        "spec_ref": "200001",
                        "despatched_qty": 0,
                        "routing": "BOUGHT IN",
                    },
                ],
            }
        if name == "get_job":
            if args["works_order"] == "30000101":
                return {
                    "works_order": "30000101",
                    "spec_ref": "200001",
                    "operations": [
                        {"sequence": 10, "booked_qty": 5, "last_booked": "12/01/26"},
                        {"sequence": 20, "booked_qty": 0, "last_booked": ""},
                    ],
                }
            raise PermanentError("works order not found")
        return {"op": name, **args}


def run(extractor: Extractor, stages: list[str]) -> None:
    asyncio.run(extractor.run(stages))


async def no_sleep(_: float) -> None:
    return None


def make(root: Path, source: FakeSource, **kwargs: Any) -> Extractor:
    return Extractor(
        source,
        Store(root),
        Pacer(delay=0, retries=2, sleep=no_sleep),
        since=date(2020, 1, 1),
        today=date(2026, 12, 11),
        calendar_years=[2026],
        **kwargs,
    )


class ExtractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_every_call_is_a_registered_read(self) -> None:
        extract.check_read_only()  # raises SystemExit on any write or unknown call

    def test_a_full_run_saves_one_file_per_record_and_a_manifest(self) -> None:
        source = FakeSource()
        run(make(self.root, source), list(extract.STAGES))
        manifest = json.loads((self.root / "manifest.json").read_text())
        self.assertEqual(manifest["format"], extract.FORMAT)
        self.assertTrue(manifest["complete"])
        self.assertEqual(manifest["stages"]["customers"]["records"], 2)
        spec = Store(self.root).read("specs", "200001")
        assert spec is not None
        # Prices and notes are read for the spec's current version.
        self.assertEqual(spec["data"]["prices"]["version"], 2)
        # Earlier versions' prices and notes are read too.
        self.assertEqual(spec["data"]["versions"]["1"]["prices"]["version"], 1)
        self.assertEqual(spec["data"]["records"]["versions"][0]["version"], 1)
        # Each order once although the lists repeat it, including the one older than
        # --since that only the customer's history lists; bought-in lines have no job.
        self.assertEqual(
            [o["key"] for o in Store(self.root).records("sales_orders")],
            ["299001", "300001"],
        )
        jobs = {j["key"]: j["data"] for j in Store(self.root).records("jobs")}
        self.assertEqual(sorted(jobs), ["299001-1", "300001-1"])
        self.assertEqual(jobs["300001-1"]["job"]["works_order"], "30000101")
        # Bookings are read for the operation that has any.
        self.assertEqual([b["operation"] for b in jobs["300001-1"]["bookings"]], ["10"])
        # Only despatched lines are asked for their despatches.
        self.assertEqual(
            [d["key"] for d in Store(self.root).records("despatches")],
            ["299001-1", "300001-1"],
        )
        # POs from the PO book and from each supplier's history.
        self.assertEqual(
            [p["key"] for p in Store(self.root).records("purchase_orders")],
            ["70001", "70002"],
        )
        self.assertEqual(
            sorted(t["key"] for t in Store(self.root).records("trips")),
            ["collection-7", "delivery-7", "list-collection", "list-delivery"],
        )
        self.assertEqual([q["key"] for q in Store(self.root).records("quality")], ["1"])
        self.assertEqual(manifest["stages"]["live"]["records"], 3)
        # Parts with no stock now are read for their movement history only.
        self.assertEqual(
            [r["key"] for r in Store(self.root).records("stock")],
            ["finished-200001.001"],
        )
        self.assertEqual(
            [r["key"] for r in Store(self.root).records("stock_history")],
            ["finished-200002.001"],
        )

    def test_long_lists_and_period_reports_are_read_a_year_at_a_time(self) -> None:
        source = FakeSource()
        run(make(self.root, source), ["lists", "history_reports"])
        orders = [c[2] for c in source.calls if c[1] == "orders-by-date"]
        self.assertEqual(len(orders), 7)  # 2020 .. 2026
        self.assertEqual(orders[0], {"date_from": "2020-01-01", "date_to": "2020-12-31"})
        self.assertEqual(orders[-1], {"date_from": "2026-01-01", "date_to": extract.FAR_FUTURE})
        merged = Store(self.root).read("lists", "orders-by-date")
        assert merged is not None
        self.assertEqual(len(merged["data"]["rows"]), 14)
        self.assertEqual(len(merged["data"]["chunks"]), 7)
        gp = [c[2] for c in source.calls if c[1] == "gross-profit"]
        self.assertEqual(gp[-1]["date_to"], "2026-12-11")  # a report's year ends today
        sv = [c[2] for c in source.calls if c[1] == "sales-valuation"]
        self.assertIn({"year": 2021, "report": "margin"}, sv)
        self.assertEqual(
            len(Store(self.root).records("history_reports")),
            len(extract.HISTORY_REPORTS) * 7,
        )

    def test_never_calls_an_operation_that_prints(self) -> None:
        original = extract.READ_OPERATIONS
        extract.READ_OPERATIONS = original | {"pallet_labels"}
        try:
            with self.assertRaises(SystemExit):
                extract.check_read_only()
        finally:
            extract.READ_OPERATIONS = original

    def test_a_pdf_is_kept_base64_encoded(self) -> None:
        from orderline_connector.writes.operation import PdfDocument

        data = extract.jsonable(PdfDocument(filename="r.pdf", pdf=b"%PDF-\xff"))
        self.assertEqual(data["filename"], "r.pdf")
        self.assertEqual(data["pdf_base64"], "JVBERi3/")

    def test_the_archive_holds_every_record_rows_and_pdfs(self) -> None:
        run(make(self.root / "snap", FakeSource()), list(extract.STAGES))
        db = self.root / "archive.sqlite"
        counts = archive.load(self.root / "snap", db)
        files = list((self.root / "snap").glob("*/*.json"))
        self.assertEqual(sum(counts.values()), len(files))
        con = sqlite3.connect(db)
        try:
            (records,) = con.execute("SELECT count(*) FROM records").fetchone()
            self.assertEqual(records, len(files))
            self.assertEqual(
                con.execute("SELECT code FROM list_customers ORDER BY row_no").fetchall(),
                [("ZZC1",), ("ZZC2",)],
            )
            # A history report's years share one view.
            (years,) = con.execute("SELECT count(DISTINCT key) FROM report_gross_profit").fetchone()
            self.assertEqual(years, 7)
            (pdf,) = con.execute(
                "SELECT content FROM files WHERE key = 'customer-status'"
            ).fetchone()
            self.assertEqual(pdf, b"%PDF-")
            name = con.execute(
                "SELECT json_extract(data, '$.spec.spec_ref') FROM records"
                " WHERE stage = 'specs' AND key = '200001'"
            ).fetchone()
            self.assertEqual(name, ("200001",))
            (rows,) = con.execute("SELECT count(*) FROM rows").fetchone()
        finally:
            con.close()
        # Loading again replaces, never duplicates.
        archive.load(self.root / "snap", db)
        con = sqlite3.connect(db)
        try:
            self.assertEqual(con.execute("SELECT count(*) FROM rows").fetchone(), (rows,))
        finally:
            con.close()

    def test_a_second_run_reads_nothing_again(self) -> None:
        run(make(self.root, FakeSource()), list(extract.STAGES))
        again = FakeSource()
        run(make(self.root, again), list(extract.STAGES))
        self.assertEqual([c for c in again.calls if c[0] != "enquiry"], [])
        self.assertEqual(again.calls, [])

    def test_only_reruns_the_named_stage(self) -> None:
        run(make(self.root, FakeSource()), list(extract.STAGES))
        again = FakeSource()
        run(make(self.root, again, refresh=True), ["suppliers"])
        self.assertEqual(again.calls, [("operation", "get_supplier", {"code": "ZZS1"})])

    def test_transient_failures_are_retried_with_backoff(self) -> None:
        source = FakeSource()
        source.fail['get_customer:{"code": "ZZC1"}'] = [
            TransientError("502"),
            TransientError("502"),
        ]
        waits: list[float] = []

        async def sleep(seconds: float) -> None:
            waits.append(seconds)

        extractor = make(self.root, source)
        extractor.pacer = Pacer(delay=0, retries=2, sleep=sleep)
        run(extractor, ["lists", "customers"])
        self.assertTrue(Store(self.root).done("customers", "ZZC1"))
        self.assertEqual(len(waits), 2)
        self.assertLess(waits[0], waits[1])  # exponential

    def test_a_record_that_keeps_failing_is_logged_and_read_next_time(self) -> None:
        source = FakeSource()
        source.fail['get_customer:{"code": "ZZC1"}'] = [TransientError("502")] * 3
        run(make(self.root, source), ["lists", "customers"])
        self.assertFalse(Store(self.root).done("customers", "ZZC1"))
        self.assertTrue(Store(self.root).done("customers", "ZZC2"))
        errors = (self.root / "errors.jsonl").read_text().splitlines()
        self.assertEqual(json.loads(errors[0])["key"], "ZZC1")
        again = FakeSource()
        run(make(self.root, again), ["customers"])
        self.assertEqual(again.calls, [("operation", "get_customer", {"code": "ZZC1"})])

    def test_a_partly_read_record_is_saved_incomplete(self) -> None:
        source = FakeSource()
        args = json.dumps({"spec_ref": "200001", "version": 2}, sort_keys=True)
        source.fail[f"spec_prices:{args}"] = [TransientError("timeout")] * 3
        run(make(self.root, source), ["lists", "specs"])
        self.assertFalse(Store(self.root).done("specs", "200001"))
        run(make(self.root, FakeSource()), ["specs"])
        self.assertTrue(Store(self.root).done("specs", "200001"))

    def test_limit_caps_new_records_and_leaves_the_snapshot_incomplete(self) -> None:
        run(make(self.root, FakeSource(), limit=1), list(extract.STAGES))
        manifest = json.loads((self.root / "manifest.json").read_text())
        self.assertEqual(manifest["stages"]["customers"]["records"], 1)
        self.assertFalse(manifest["complete"])

    def test_keys_with_odd_characters_get_distinct_file_names(self) -> None:
        a = extract.file_key("ECT 32 B W-48.0000 x80.0000")
        b = extract.file_key("ECT 32 B W/48.0000 x80.0000")
        self.assertNotEqual(a, b)
        self.assertNotIn(" ", a)

    def test_refuses_to_write_inside_a_git_checkout(self) -> None:
        (self.root / ".git").mkdir()
        with self.assertRaises(SystemExit):
            extract._refuse_repo_dir(self.root / "snapshot")

    def test_progress_shows_each_stage_against_what_it_will_hold(self) -> None:
        import progress

        seen: list[str] = []
        asyncio.run(make(self.root, FakeSource()).run(["lists", "customers", "specs"], seen.append))
        self.assertEqual(seen, ["lists", "customers", "specs"])  # the archive hook
        text = progress.report(self.root)
        lines = {line.split()[0]: line.split() for line in text.splitlines() if line.strip()}
        self.assertEqual(lines["customers"][1:4], ["2", "2", "100%"])
        self.assertEqual(lines["specs"][1:4], ["1", "1", "100%"])
        self.assertEqual(lines["sales_orders"][1:3], ["0", "1"])  # from the lists read so far
        self.assertIn("not running", text)

    def test_progress_names_the_stage_running_now(self) -> None:
        import progress

        run(make(self.root, FakeSource()), ["lists"])
        manifest = json.loads((self.root / "manifest.json").read_text())
        manifest["running"] = {"stage": "customers", "started_at": "2026-12-11T23:00:00+00:00"}
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        self.assertIn("running: customers", progress.report(self.root))

    def test_a_refused_run_exits_2_so_a_service_does_not_restart_it(self) -> None:
        (self.root / ".git").mkdir()
        argv = sys.argv
        sys.argv = ["extract.py", "--out", str(self.root / "snapshot")]
        try:
            self.assertEqual(extract.main(), extract.EXIT_REFUSED)
        finally:
            sys.argv = argv
            logging.getLogger().handlers.clear()  # main() set up logging


if __name__ == "__main__":
    unittest.main()
