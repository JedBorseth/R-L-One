"""Offline tests for extract.py and prepare.py on made-up ZZ workbooks and records.

uv run --with openpyxl python -m unittest discover -s tools/quote-import
"""

from __future__ import annotations

import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).parent))

import extract
import prepare


def write(path: Path, sheets: dict[str, dict[str, object]]) -> None:
    workbook = openpyxl.Workbook()
    workbook.remove(workbook.active)
    for name, cells in sheets.items():
        sheet = workbook.create_sheet(name)
        for ref, value in cells.items():
            sheet[ref] = value
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(path)


LETTER = {
    "A1": "R&L Packaging",
    "A7": "ZZ Test Widgets",
    "A8": "1 Test Road",
    "A11": "Attn:",
    "B11": "Pat Example",
    "C11": "Email",
    "A13": "QUOTE #",
    "B13": "ZZW7",
    "A15": "Date",
    "B15": dt.datetime(2026, 11, 3),
    "A17": "Item",
    "C17": "Specification",
    "F17": "Quantity",
    "G17": "Per Unit",
    "I17": dt.datetime(2026, 4, 22),
    "J17": dt.datetime(2026, 8, 1),
    "J18": 0.12,
    "A19": "ZZW7",
    "C19": "10 x 8 x 6",
    "F19": 500,
    "G19": 1.5,
    "I19": 1.34,
    "J19": 1.5,
    "A20": "RSC",
    "C20": "ECT32 C Kraft",
    "F20": 1000,
    "G20": 1.25,
    "C21": "Plain",
    "A30": "Pallet charge $12 per",
    "A32": "If you have any questions regarding the above quote, please call.",
}

DOCKET = {
    "A1": "Created By",
    "B1": "ZZ",
    "A2": "Customer",
    "B2": "ZZ Test Widgets",
    "E4": "Type",
    "F4": "RSC",
    "G3": "Style #",
    "G4": 201,
    "E5": "ect",
    "F5": 32,
    "E6": "flute",
    "F6": "C",
    "E7": "Color",
    "F7": "Kraft",
    "A9": "Item #",
    "B9": "ZZW7",
    "A10": "Product",
    "B10": "10 x 8 x 6 ECT32 C Kraft RSC",
    "A11": "Quantity",
    "B11": 500,
    "A12": "Steel Die #",
    "A13": "Print Plate #",
    "B13": "ZZ-PLATE-1",
    "E17": "Size - Inch",
    "F17": 10,
    "G17": 8,
    "H17": 6,
    "E26": "CAD #",
    "F26": "ZZ-CAD-1",
    "E30": "Color",
    "F30": "Black",
    "A30": "Comment 1",
    "B30": "Uses ZZ sheet",
}


class ExtractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.item_dir = (
            self.root / "Z/ZZ Test Widgets - ZZW - 2026/Actualized/ZZW7 Widget Box - 2026"
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def items(self) -> list[extract.Item]:
        return list(extract.walk(self.root))

    def test_letter_and_docket(self) -> None:
        write(self.item_dir / "ZZW7 Widget Box.xlsx", {"Sheet1": LETTER})
        write(self.item_dir / "ZZW7 Docket - 10 x 8 x 6.xlsx", {"Form": DOCKET})
        [item] = self.items()
        self.assertEqual(item.customer_code, "ZZW")
        self.assertEqual(item.item_no, "ZZW7")
        self.assertEqual(item.year_tag, 2026)
        [letter] = item.letters
        self.assertEqual(letter.quote_no, "ZZW7")
        self.assertEqual(letter.date, "2026-11-03")
        self.assertEqual(letter.attn, ["Pat Example"])
        self.assertEqual(letter.price_header, "Per Unit")
        [line] = letter.lines
        self.assertEqual(line.item, ["ZZW7", "RSC"])
        self.assertEqual(line.specification, ["10 x 8 x 6", "ECT32 C Kraft", "Plain"])
        self.assertEqual([(b.quantity, b.price) for b in line.breaks], [(500, 1.5), (1000, 1.25)])
        self.assertEqual(
            line.breaks[0].history,
            [
                {"date": "2026-04-22", "increase": None, "price": 1.34},
                {"date": "2026-08-01", "increase": 0.12, "price": 1.5},
            ],
        )
        self.assertEqual(letter.notes, ["Pallet charge $12 per"])
        [docket] = item.dockets
        self.assertEqual((docket.ect, docket.flute, docket.colour), ("32", "C", "Kraft"))
        self.assertEqual(docket.print_colours, "Black")
        self.assertEqual(docket.style_no, 201)
        self.assertEqual(docket.product_size, [10.0, 8.0, 6.0])
        self.assertEqual((docket.plate_ref, docket.cad_ref), ("ZZ-PLATE-1", "ZZ-CAD-1"))
        self.assertEqual(item.problems, [])
        self.assertEqual(item.confidence, "high")

    def test_classified_by_content_not_name(self) -> None:
        # A docket saved without "Docket" in its name is still a docket.
        write(self.item_dir / "ZZW7 NEW 10 x 8 x 6.xlsx", {"Form": DOCKET})
        [item] = self.items()
        self.assertEqual(len(item.dockets), 1)
        self.assertEqual(item.letters, [])
        self.assertIn("no quote letter", item.problems)
        self.assertEqual(item.confidence, "medium")

    def test_old_documents_and_damaged_files(self) -> None:
        write(self.item_dir / "Old Documents/ZZW7 old.xlsx", {"Sheet1": LETTER})
        (self.item_dir / "ZZW7 cut short.xlsx").write_bytes(b"PK\x03\x04 not really")
        (self.item_dir / "ZZW7.pdf").write_bytes(b"%PDF-1.4")
        [item] = self.items()
        self.assertEqual(item.letters, [])
        self.assertTrue(all("Old Documents" not in f for f in item.files))
        self.assertTrue(any("short download" in p for p in item.problems))
        self.assertEqual(item.confidence, "low")

    def test_size_cells_that_disagree_are_flagged(self) -> None:
        docket = dict(DOCKET, F17=12, G17=9, H17=6)
        write(self.item_dir / "ZZW7 Docket.xlsx", {"Form": docket})
        [item] = self.items()
        self.assertTrue(any("size cells say" in p for p in item.problems))

    def test_blank_size_and_millimetres_are_not_flagged(self) -> None:
        self.assertIsNone(extract.size_note([10, 8, 6], [16.375, 37.25]))
        self.assertIsNone(extract.size_note([280, 265], [11, 10.4375]))
        self.assertEqual(extract.size_of("Shims 1 1/2 x 36"), [1.5, 36.0])

    def test_item_number_from_the_docket_when_the_folder_has_none(self) -> None:
        folder = self.root / "Z/ZZ Test Widgets - 2026/Actualized/OL - ZZW7 Widget Box - 2026"
        write(folder / "Widget Docket.xlsx", {"Form": DOCKET})
        loose = self.root / "Z/ZZ Test Widgets - 2026/Actualized/Widget Price List"
        write(loose / "Docket.xlsx", {"Form": DOCKET})
        items = {i.item_folder: i for i in self.items()}
        self.assertEqual(items["OL - ZZW7 Widget Box - 2026"].item_no, "ZZW7")
        self.assertEqual(items["OL - ZZW7 Widget Box - 2026"].item_no_from, "folder")
        self.assertEqual(items["Widget Price List"].item_no, "ZZW7")
        self.assertEqual(items["Widget Price List"].item_no_from, "file")

    def test_main_writes_items_and_index(self) -> None:
        write(self.item_dir / "ZZW7 Widget Box.xlsx", {"Sheet1": LETTER})
        out = self.root.parent / (self.root.name + "-out")
        extract.main(["--snapshot", str(self.root), "--out", str(out)])
        [path] = (out / "items").glob("*.json")
        self.assertEqual(json.loads(path.read_text())["item_no"], "ZZW7")
        self.assertIn("ZZW7", (out / "index.csv").read_text())


def record(**changes: object) -> prepare.Record:
    base: dict[str, object] = {
        "item_no": "ZZW7",
        "item_no_from": "folder",
        "folder_id": "zz",
        "confidence": "high",
        "customer_folder": "ZZ Test Widgets - ZZW - 2026",
        "customer_name": "ZZ Test Widgets",
        "customer_code": "ZZW",
        "actualized_note": "",
        "item_folder": "ZZW7 Widget Box - 2026",
        "year_tag": 2026,
        "source_file": "ZZW7.xlsx",
        "letter_file": None,
        "files": [],
        "description": "",
        "customer_ref": "",
        "docket_type": None,
        "box_type": None,
        "style_no": None,
        "ect": None,
        "flute": None,
        "colour": None,
        "size": [],
        "die_ref": None,
        "plate_ref": None,
        "cad_ref": None,
        "print_colours": None,
        "out_per_sheet": None,
        "stock_sheet_no": None,
        "partition_layout": None,
        "quote_no": None,
        "quote_date": "2026-03-01",
        "price_unit": "EAC",
        "problems": ["no prices on the letter for this item"],
    }
    return prepare.Record(**{**base, **changes})  # type: ignore[arg-type]


class PrepareTest(unittest.TestCase):
    def test_sizes_as_letters_write_them(self) -> None:
        for text, size in {
            "10 x 8 x 6": [10, 8, 6],
            "Inside Dim: 14+1/4 x 11+1/8 x 12+13/16": [14.25, 11.125, 12.8125],
            '15" x 12 x 10': [15, 12, 10],
            "15 1/8 x 11 7/8 x 5 7/8 48DW": [15.125, 11.875, 5.875],
            "6-1/2 x 3-7/16 x 91-13/16": [6.5, 3.4375, 91.8125],
            "285mm x 210 x 220": [285, 210, 220],
            "Shims 1 1/2 x 36": [1.5, 36],
        }.items():
            self.assertEqual(prepare.size_of(text), size, text)

    def test_item_number_on_a_docket(self) -> None:
        self.assertEqual(prepare.docket_item_no("ZZW59  U-Pad"), "ZZW59")
        self.assertEqual(prepare.docket_item_no("ZZW 138A"), "ZZW138A")
        self.assertEqual(prepare.docket_item_no("ZZW138 A"), "ZZW138A")
        self.assertIsNone(prepare.docket_item_no("Widget"))

    def test_docket_and_letter_that_agree(self) -> None:
        docket = "14.25 x 11.125 x 5 ECT48 BC RSC 146med upgrade"
        for letter in (
            "11-1/8 x 14-1/4 x 5 ECT48 DW Kraft 146med",
            "362mm x 283 x 127 48DW Kraft",
            "ZZW25B Custom Box",
            'Ships on custom Pallet 25" x 104" x 40',
            "Mill Scores at 5 x 11.75 x 5.125 x 11.75 x 5",
            "9 x 9 x 9 ECT32 C, 14.25 x 11.125 x 5 ECT48 BC",
        ):
            self.assertEqual(prepare.disagreements(docket, letter), [], letter)

    def test_docket_and_letter_that_disagree(self) -> None:
        [size, board, medium] = prepare.disagreements(
            "16 x 16 x 59 ECT32 C 161med upgrade", "16 x 16 x 60 ECT48 DW 146med upgrade"
        )
        self.assertIn("docket 16 x 16 x 59, letter 16 x 16 x 60", size)
        self.assertIn("docket ECT32 C, letter ECT48 BC", board)
        self.assertIn("docket 161med, letter 146med", medium)


def fill(**changes: object) -> dict[str, object]:
    base: dict[str, object] = {
        "item_no": "ZZW7",
        "filled_from": ["ZZW7 Letter.pdf"],
        "description": "12 x 10 x 8 ECT32 C Kraft RSC",
        "size": [12, 10, 8],
        "ect": "32",
        "flute": "C",
        "colour": "Kraft",
        "style": "201",
        "price_unit": "EAC",
        "breaks": [
            {"quantity": 1000, "price": 1.1, "currency": "CAD"},
            {"quantity": 500, "price": 1.25, "currency": "CAD"},
        ],
        "quote_date": None,
        "notes": "Prices from the PDF letter.",
    }
    return {**base, **changes}


class FillTest(unittest.TestCase):
    def test_fill_replaces_what_was_missing_and_marks_it(self) -> None:
        r = record()
        prepare.apply_fill(r, fill())
        self.assertEqual(r.size, [12.0, 10.0, 8.0])
        self.assertEqual((r.ect, r.flute, r.colour, r.style_no), ("32", "C", "Kraft", 201))
        self.assertEqual([(b.quantity, b.price) for b in r.breaks], [(500, 1.25), (1000, 1.1)])
        self.assertEqual(
            [(h.priced_on, h.quantity) for h in r.history],
            [
                ("2026-03-01", 500),
                ("2026-03-01", 1000),
            ],
        )
        self.assertEqual(r.confidence, "medium")
        self.assertEqual(len(r.problems), 1)
        self.assertIn("filled in by Claude from ZZW7 Letter.pdf", r.problems[0])

    def test_nulls_keep_what_the_script_read(self) -> None:
        r = record(ect="44", flute="BC", size=[20.0, 16.0, 10.0])
        prepare.apply_fill(r, fill(ect=None, flute=None, size=None, breaks=None, price_unit=None))
        self.assertEqual((r.ect, r.flute, r.size), ("44", "BC", [20.0, 16.0, 10.0]))
        self.assertEqual(r.breaks, [])

    def test_prices_in_an_unknown_unit_are_not_loaded(self) -> None:
        r = record()
        prepare.apply_fill(r, fill(notes="Poly tubing priced per pound, 500 lb minimum."))
        self.assertEqual(r.breaks, [])
        self.assertTrue(any("unit RL One has no code" in p for p in r.problems))

    def test_us_dollars_are_flagged(self) -> None:
        r = record()
        prepare.apply_fill(r, fill(breaks=[{"quantity": 100, "price": 3.5, "currency": "USD"}]))
        self.assertIn(prepare.USD_PROBLEM, r.problems)


if __name__ == "__main__":
    unittest.main()
