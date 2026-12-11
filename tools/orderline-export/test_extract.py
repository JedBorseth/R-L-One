"""Offline tests for extract.py: a fake source stands in for OrderlineBOX, so nothing here
touches the network. Run with the connector's environment:

    uv run --project ~/orderlineconnector python -m unittest tools/orderline-export/test_extract.py
"""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parent))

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
            "stock": [{"part_no": "200001.001", "kind": "finished", "stock": 10}],
            "invoices": [{"invoice_no": "500001", "sales_order": "300001"}],
        }
        return {"enquiry": key, "rows": rows.get(key, []), "truncated": False}

    async def report(self, key: str, params: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("report", key, params))
        return {"report": key, "columns": [], "rows": []}

    async def operation(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("operation", name, args))
        self._maybe_fail(f"{name}:{json.dumps(args, sort_keys=True)}")
        if name == "reference_data":
            return {"table": args["table"], "rows": [{"code": "ZZ1", "description": "ZZ code"}]}
        if name == "get_spec":
            return {"spec_ref": args["spec_ref"], "version": 2}
        if name == "get_sales_order":
            return {
                "sales_order": args["sales_order"],
                "lines": [
                    {"line": 1, "spec_ref": "200001", "despatched_qty": 5, "routing": "JLP"},
                    {"line": 2, "spec_ref": "200001", "despatched_qty": 0, "routing": "BOUGHT IN"},
                ],
            }
        if name == "get_job":
            if args["works_order"] == "30000101":
                return {"works_order": "30000101", "spec_ref": "200001"}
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
        # One order although the list repeats it; its bought-in line has no job.
        self.assertEqual(manifest["stages"]["sales_orders"]["records"], 1)
        jobs = Store(self.root).records("jobs")
        self.assertEqual([j["key"] for j in jobs], ["300001-1"])
        self.assertEqual(jobs[0]["data"]["job"]["works_order"], "30000101")
        # Only the despatched line is asked for its despatches.
        self.assertEqual([d["key"] for d in Store(self.root).records("despatches")], ["300001-1"])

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


if __name__ == "__main__":
    unittest.main()
