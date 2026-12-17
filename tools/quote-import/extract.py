# /// script
# requires-python = ">=3.12"
# dependencies = ["openpyxl>=3.1"]
# ///
"""Read RL Packaging's actualized quote folders into one JSON file per item, offline.

Step 2 of the quote import (docs/quote-import.md). Step 1 copies the folders off OneDrive
into a snapshot; this reads that snapshot and never touches OneDrive or a database:

    uv run tools/quote-import/extract.py --snapshot ~/rl-quote-import/snapshot \\
        --out ~/rl-quote-import/extracted

The snapshot keeps the shared drive's layout, ``<A-Z>/<Customer>[ - CODE] - <year>/
Actualized[ - note]/<item folder>/``. Each item folder becomes ``items/<id>.json`` holding
what the quote letter and the dockets say, cell by cell where it matters, plus the problems
found and a confidence. ``index.csv`` lists every item on one row for the review sheet.

The letters and dockets are Excel templates that changed over the years, so fields are
found by their labels ("Item #", "Product", "CAD #") rather than by fixed cells. Nothing
here guesses: a field it cannot find stays empty and becomes a problem, for Claude or a
person to settle in the next step.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import re
import sys
import warnings
import zipfile
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import openpyxl

warnings.filterwarnings("ignore", module="openpyxl")

EXTRACTOR_VERSION = 1

# The customer folder: "ZZ Widgets Ltd - ZZW - 2026" or "ZZ Screens - 2026".
CUSTOMER_FOLDER = re.compile(r"^(?P<name>.+?)(?: - (?P<code>[A-Z0-9]{2,8}))? - (?P<year>20\d\d)$")
# An item number at the start of a name: ZZW157, ZZW255K, ZZWSTOCKE4, 1234.
ITEM_NO = re.compile(r"^(?P<item>[A-Z][A-Z0-9]*?\d+[A-Z]?|\d{3,5})(?=$|[\s\-_.,(])")
YEAR_TAG = re.compile(r"\s-\s*(?P<year>20\d\d)\s*$")
# "31 x 24 x 6", "48.5 x 7 x 31.75", "26.5 x 24": the size in a product line.
SIZE = re.compile(
    r"(?<![\d.])(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)(?:\s*[xX×]\s*(\d+(?:\.\d+)?))?"
)
# "ECT32 C Kraft", "ECT48 DW", "EC32 C", "ECT44C", "ECT 51 BC WHITE".
BOARD = re.compile(
    r"\bECT?\s*(?P<ect>\d{2})\s*(?P<flute>BC|EB|DW|SW|[ABCEF])?\b\s*(?P<colour>kraft|white|mottled)?",
    re.IGNORECASE,
)
# An item number inside a letter's item column ("ZZW27B", "RL# - ZZW1A"); not a board grade.
LETTER_ITEM_NO = re.compile(r"\b(?!ECT?\d)[A-Z]{2,}\d+[A-Z]?\b")
ERROR_VALUES = {"#N/A", "#VALUE!", "#REF!", "#DIV/0!", "#NAME?", "#NUM!", "#NULL!"}
SKIP_DIRS = re.compile(r"^(\d+\s*)?(old|obsolete)\b", re.IGNORECASE)


def clean(value: Any) -> Any:
    """A cell's value, with blanks and Excel error values as None and text stripped."""
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        return None if text == "" or text.upper() in ERROR_VALUES else text
    if isinstance(value, dt.datetime):
        return value.date().isoformat()
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def as_text(value: Any) -> str:
    return "" if value is None else str(value)


class Grid:
    """A sheet's non-empty cells, addressed by (row, column) from 1."""

    def __init__(self, sheet: Any, max_row: int = 80, max_col: int = 20) -> None:
        self.cells: dict[tuple[int, int], Any] = {}
        for row in sheet.iter_rows(max_row=max_row, max_col=max_col):
            for cell in row:
                value = clean(getattr(cell, "value", None))
                if value is not None and hasattr(cell, "row"):
                    self.cells[(cell.row, cell.column)] = value

    def get(self, row: int, col: int) -> Any:
        return self.cells.get((row, col))

    def find(self, *labels: str, max_col: int = 20) -> tuple[int, int] | None:
        """The first cell, row by row, whose text is one of `labels` (case-insensitive)."""
        wanted = {label.lower() for label in labels}
        for (row, col), value in sorted(self.cells.items()):
            if col <= max_col and isinstance(value, str) and value.lower().rstrip(":") in wanted:
                return row, col
        return None

    def right_of(self, *labels: str, span: int = 3, max_col: int = 20) -> Any:
        """The first value within `span` cells right of a label, or None."""
        at = self.find(*labels, max_col=max_col)
        if at is None:
            return None
        row, col = at
        for c in range(col + 1, col + 1 + span):
            value = self.get(row, c)
            if value is not None:
                return value
        return None

    def numbers_right_of(self, *labels: str, count: int = 4) -> list[float]:
        at = self.find(*labels)
        if at is None:
            return []
        row, col = at
        values = [self.get(row, c) for c in range(col + 1, col + 1 + count)]
        return [v for v in values if isinstance(v, int | float)]

    def text(self) -> str:
        """Every cell as `A1: value` lines, for whoever reads the item next."""
        return "\n".join(
            f"{openpyxl.utils.get_column_letter(c)}{r}: {v}"
            for (r, c), v in sorted(self.cells.items())
        )


@dataclass
class Docket:
    file: str
    template: str
    created_by: str | None = None
    customer: str | None = None
    item_no: str | None = None
    product: str | None = None
    docket_type: str | None = None
    box_type: str | None = None
    style_no: int | None = None
    ect: str | None = None
    flute: str | None = None
    colour: str | None = None
    product_size: list[float] = field(default_factory=list)
    entered_size: list[float] = field(default_factory=list)
    die_ref: str | None = None
    plate_ref: str | None = None
    cad_ref: str | None = None
    print_cad_ref: str | None = None
    print_colours: str | None = None
    out_per_sheet: int | None = None
    stock_sheet_no: str | None = None
    partition_layout: str | None = None
    order_qty: Any = None
    order_date: str | None = None
    po: str | None = None
    pallet: dict[str, Any] = field(default_factory=dict)
    comments: list[str] = field(default_factory=list)


@dataclass
class PriceBreak:
    row: int
    quantity: float
    price: float | None
    currency: str
    # Earlier prices from the letter's dated columns: [{"date", "price", "increase"}].
    history: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class LetterLine:
    """One row band of the letter's table: an item label, its specification text and breaks."""

    first_row: int
    item: list[str] = field(default_factory=list)
    specification: list[str] = field(default_factory=list)
    breaks: list[PriceBreak] = field(default_factory=list)


@dataclass
class Letter:
    file: str
    quote_no: str | None = None
    date: str | None = None
    attn: list[str] = field(default_factory=list)
    account_exec: str | None = None
    customer_lines: list[str] = field(default_factory=list)
    price_header: str = ""
    price_columns: list[dict[str, Any]] = field(default_factory=list)
    lines: list[LetterLine] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


@dataclass
class Item:
    id: str
    letter_folder: str
    customer_folder: str
    customer_name: str
    customer_code: str | None
    actualized_note: str
    item_folder: str
    item_no: str | None
    year_tag: int | None
    # "folder" when the folder's name gives the item number, "file" when a docket or letter.
    item_no_from: str = "folder"
    files: list[str] = field(default_factory=list)
    letters: list[Letter] = field(default_factory=list)
    dockets: list[Docket] = field(default_factory=list)
    unread: list[dict[str, str]] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    confidence: str = "low"
    cells: dict[str, str] = field(default_factory=dict)
    extractor_version: int = EXTRACTOR_VERSION


def board_of(text: str | None) -> dict[str, str] | None:
    if not text:
        return None
    match = BOARD.search(text)
    if not match:
        return None
    flute = (match["flute"] or "").upper()
    flute = {"DW": "BC", "EB": "BE", "SW": ""}.get(flute, flute)
    return {"ect": match["ect"], "flute": flute, "colour": (match["colour"] or "").title()}


FRACTION = re.compile(r"(\d+)(?:\s+|-)(\d+)/(\d+)")


def size_of(text: str | None) -> list[float]:
    if not text:
        return []
    # "1 1/2" and "1-1/2" become 1.5 before the size is read.
    text = FRACTION.sub(lambda m: str(int(m[1]) + int(m[2]) / int(m[3])), text)
    match = SIZE.search(text)
    return [] if not match else [float(g) for g in match.groups() if g is not None]


def size_note(product: list[float], cells: list[float]) -> str | None:
    """Why the product's size and the size cells differ, or None when they agree or the
    difference is understood: two numbers in the cells under a three-number product are the
    blank or sheet, and a product in millimetres has its cells in inches."""
    if not product or not cells:
        return None
    if sorted(product[:2]) == sorted(cells[:2]):
        return None
    if len(product) == 3 and len(cells) == 2:
        return None
    inches = [round(v / 25.4 * 16) / 16 for v in product]
    if max(product) > 60 and all(abs(a - b) <= 0.125 for a, b in zip(inches, cells, strict=False)):
        return None
    return f"product says {product}, size cells say {cells}"


# Words that are column headings, never a board's value.
HEADINGS = {"ect", "flute", "type", "color", "colour", "material", "partition type", "die cut"}


def board_field(grid: Grid, labels: tuple[str, ...], max_col: int = 20) -> str | None:
    """A board field beside its label, or under it where the docket lays ECT / Flute / Type
    out as headings over a row of values."""
    at = grid.find(*labels, max_col=max_col)
    if at is None:
        return None
    row, col = at
    for value in (grid.get(row, col + 1), grid.get(row + 1, col)):
        text = as_text(value)
        if text and text.lower() not in HEADINGS:
            return text
    return None


def read_docket(grid: Grid, file: str) -> Docket:
    template = "partition" if grid.find("Partition Dockets") else "form"
    d = Docket(file=file, template=template)
    d.created_by = as_text(grid.right_of("Created By")) or None
    d.customer = as_text(grid.right_of("Customer")) or None
    d.item_no = as_text(grid.right_of("Item #", "Item", "Item#", span=2)) or None
    d.product = as_text(grid.right_of("Product", span=2)) or None
    d.docket_type = as_text(grid.right_of("Docket Type", span=1)) or None
    d.box_type = as_text(grid.right_of("Box Type", "Type", span=1, max_col=8)) or None
    style = grid.right_of("Style #", span=1)
    if style is None:
        at = grid.find("Style #")
        style = grid.get(at[0] + 1, at[1]) if at else None
    d.style_no = style if isinstance(style, int) else None
    d.ect = board_field(grid, ("ect",))
    d.flute = board_field(grid, ("flute",))
    d.colour = board_field(grid, ("Color", "Colour"), max_col=8)
    if template == "partition":
        # "Material" row under an ECT / Flute / Type header row.
        at = grid.find("Material")
        if at:
            d.ect = as_text(grid.get(at[0], at[1] + 1)) or d.ect
            d.flute = as_text(grid.get(at[0], at[1] + 2)) or d.flute
            d.colour = as_text(grid.get(at[0], at[1] + 3)) or d.colour
        d.partition_layout = as_text(grid.right_of("Cell Layout", span=3)) or None
        layout = grid.find("Cell Layout")
        if layout:
            d.partition_layout = as_text(grid.get(layout[0], layout[1] + 3)) or d.partition_layout
        d.cad_ref = as_text(grid.right_of("Cad #", span=2)) or None
    else:
        d.cad_ref = as_text(grid.right_of("CAD #", span=1)) or None
        d.print_cad_ref = as_text(grid.right_of("Print CAD #", span=1)) or None
        d.print_colours = as_text(grid.right_of("Color", span=1, max_col=8)) or None
        # The colour of the board is the first "Color" label (E7); the print colour is the
        # one beside "Print Die Location" (E30). Both are labelled "Color".
        colours = [
            (r, c)
            for (r, c), v in grid.cells.items()
            if isinstance(v, str) and v.lower() == "color"
        ]
        colours.sort()
        d.colour = as_text(grid.get(colours[0][0], colours[0][1] + 1)) if colours else None
        d.print_colours = (
            as_text(grid.get(colours[1][0], colours[1][1] + 1)) or None
            if len(colours) > 1
            else None
        )
    d.die_ref = as_text(grid.right_of("Steel Die #", "Steel Die", span=1)) or None
    d.plate_ref = as_text(grid.right_of("Print Plate #", "Print Plate", span=1)) or None
    d.product_size = size_of(d.product)
    d.entered_size = [v for v in grid.numbers_right_of("Size - Inch", count=3) if v]
    out = grid.right_of("Out per sheet", "Die Out", span=1)
    d.out_per_sheet = out if isinstance(out, int) else None
    sage = grid.right_of("Sheet Sage item number", span=1)
    d.stock_sheet_no = as_text(sage) or None
    d.order_qty = grid.right_of("Quantity", span=1)
    d.order_date = as_text(grid.right_of("Order Date", span=1)) or None
    d.po = as_text(grid.right_of("PO", span=1)) or None
    for label in ("Pallet Type", "QTY/BNL", "BDL/Tier", "Tier/Pallet", "Total/Pallet"):
        value = grid.right_of(label, span=1, max_col=2)
        if value is not None:
            d.pallet[label] = value
    for n in range(1, 7):
        value = grid.right_of(f"Comment {n}", span=1)
        if value is not None:
            d.comments.append(as_text(value))
    notes = grid.right_of("Notes", span=1)
    if notes is not None:
        d.comments.append(as_text(notes))
    return d


FOOTER = re.compile(
    r"^(if you have any questions|sincerely|f\.o\.b|lead time|pricing is firm"
    r"|information supplied)",
    re.IGNORECASE,
)


def read_letter(grid: Grid, file: str) -> Letter:
    letter = Letter(file=file)
    letter.quote_no = as_text(grid.right_of("QUOTE #", span=2)) or None
    letter.date = as_text(grid.right_of("Date", span=2, max_col=2)) or None
    attn_at = grid.find("Attn", max_col=2)
    if attn_at is None:
        # "Attn: Rob K" in one cell.
        for (r, c), v in sorted(grid.cells.items()):
            if c == 1 and isinstance(v, str) and v.lower().startswith("attn:"):
                attn_at = (r, c)
                name = v[5:].strip()
                if name:
                    letter.attn.append(name)
                break
    if attn_at is not None:
        r, c = attn_at
        for row in (r, r + 1):
            value = grid.get(row, c + 1)
            if isinstance(value, str) and value.lower() not in ("email", "phone:", "e-mail:"):
                letter.attn.append(value)
            for col in range(c + 2, c + 6):
                v = grid.get(row, col)
                if isinstance(v, str) and "@" in v:
                    letter.attn.append(v)
    for v in grid.cells.values():
        if isinstance(v, str) and v.lower().startswith("account exec"):
            letter.account_exec = v.split("-", 1)[-1].strip()
    header = grid.find("Item", max_col=1)
    if header is None:
        return letter
    head_row = header[0]
    # The customer's name and address sit between the letterhead and "Attn".
    stop = attn_at[0] if attn_at else head_row
    letter.customer_lines = [
        as_text(grid.get(r, 1))
        for r in range(6, stop)
        if grid.get(r, 1) is not None and "@" not in as_text(grid.get(r, 1))
    ]
    cols = {
        as_text(v).lower(): c
        for (r, c), v in grid.cells.items()
        if r == head_row and isinstance(v, str)
    }
    qty_col = cols.get("quantity") or cols.get("qty")
    dated = sorted(
        (c, v)
        for (r, c), v in grid.cells.items()
        if r == head_row and isinstance(v, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", v)
    )
    letter.price_columns = [
        {"column": c, "date": v, "increase": grid.get(head_row + 1, c)} for c, v in dated
    ]
    if qty_col is None:
        return letter
    # The price is the first headed column after the quantity: "Price Each", "Per Unit",
    # "Per Set", "Per M"... Columns further right without a date are working figures.
    dated_cols = {c for c, _ in dated}
    headed = sorted(c for c in cols.values() if c > qty_col and c not in dated_cols)
    price_col = headed[0] if headed else qty_col + 1
    letter.price_header = as_text(grid.get(head_row, price_col))
    current: LetterLine | None = None
    has_size = has_item_no = False
    blank_run = 0
    in_notes = False
    last_row = max((r for r, _ in grid.cells), default=head_row)
    for r in range(head_row + 1, last_row + 1):
        row = {c: v for (rr, c), v in grid.cells.items() if rr == r}
        texts = [as_text(v) for c, v in sorted(row.items()) if c < qty_col and isinstance(v, str)]
        if any(FOOTER.match(t) for t in texts):
            break
        qty = row.get(qty_col)
        if not row:
            blank_run += 1
            continue
        if in_notes or (blank_run >= 2 and not isinstance(qty, int | float) and current):
            in_notes = True
            letter.notes.extend(t for t in texts)
            blank_run = 0
            continue
        item_cell = as_text(row.get(1)) if row.get(1) is not None else ""
        spec = [as_text(v) for c, v in sorted(row.items()) if 1 < c < qty_col and v is not None]
        # Items often follow each other with no blank row: a second size or a second item
        # number starts the next one.
        row_size = any(SIZE.search(t) for t in [item_cell, *spec])
        row_item_no = bool(LETTER_ITEM_NO.search(item_cell))
        starts_item = (
            current is None
            or (isinstance(qty, int | float) and blank_run > 0)
            or (row_size and has_size)
            or (row_item_no and has_item_no)
        )
        if starts_item:
            current = LetterLine(first_row=r)
            letter.lines.append(current)
            has_size = has_item_no = False
        has_size = has_size or row_size
        has_item_no = has_item_no or row_item_no
        blank_run = 0
        if item_cell:
            current.item.append(item_cell)
        current.specification.extend(spec)
        if isinstance(qty, int | float):
            price = row.get(price_col) if price_col else None
            currency = "USD" if any(as_text(v).upper() == "USD" for v in row.values()) else ""
            history = [
                {"date": p["date"], "increase": p["increase"], "price": row.get(p["column"])}
                for p in letter.price_columns
                if isinstance(row.get(p["column"]), int | float)
            ]
            current.breaks.append(
                PriceBreak(
                    row=r,
                    quantity=qty,
                    price=price if isinstance(price, int | float) else None,
                    currency=currency,
                    history=history,
                )
            )
    if any(n for n in letter.notes):
        letter.notes = [n for n in letter.notes if n]
    return letter


def open_workbook(path: Path) -> Any:
    if path.stat().st_size == 0:
        raise ValueError("empty file")
    if path.suffix.lower() == ".xls":
        raise ValueError("old .xls format: convert with LibreOffice first")
    if not zipfile.is_zipfile(path):
        raise ValueError("not a complete .xlsx (a short download?)")
    return openpyxl.load_workbook(path, data_only=True, read_only=True)


def classify(workbook: Any) -> tuple[str, Grid]:
    """("docket" | "letter" | "other", the sheet that says so)."""
    if "Form" in workbook.sheetnames:
        grid = Grid(workbook["Form"], max_row=50)
        if grid.find("Product") or grid.find("Partition Dockets"):
            return "docket", grid
    first = Grid(workbook.worksheets[0])
    if first.find("QUOTE #"):
        return "letter", first
    return "other", first


def item_files(folder: Path) -> Iterator[Path]:
    for path in sorted(folder.rglob("*")):
        rel = path.relative_to(folder)
        if any(SKIP_DIRS.match(part) for part in rel.parts[:-1]):
            continue
        if path.is_file() and not path.name.startswith("~$"):
            yield path


def item_id(customer_folder: str, item_folder: str) -> str:
    digest = hashlib.sha1(f"{customer_folder}/{item_folder}".encode()).hexdigest()[:8]
    stem = ITEM_NO.match(item_folder)
    return f"{stem['item'] if stem else 'item'}-{digest}"


def build_item(
    snapshot: Path,
    letter_dir: Path,
    customer_dir: Path,
    actualized: Path,
    files: list[Path],
    label: str,
) -> Item:
    match = CUSTOMER_FOLDER.match(customer_dir.name)
    # "OL - BCF6 - 2026": the item number after an "OL - " prefix.
    item_no_match = ITEM_NO.match(re.sub(r"^OL\s*-\s*", "", label))
    year = YEAR_TAG.search(label)
    item = Item(
        id=item_id(customer_dir.name, label),
        letter_folder=letter_dir.name,
        customer_folder=customer_dir.name,
        customer_name=match["name"] if match else customer_dir.name,
        customer_code=match["code"] if match else None,
        actualized_note=actualized.name.partition(" - ")[2],
        item_folder=label,
        item_no=item_no_match["item"] if item_no_match else None,
        item_no_from="folder" if item_no_match else "",
        year_tag=int(year["year"]) if year else None,
        files=[str(f.relative_to(snapshot)) for f in files],
    )
    for path in files:
        rel = str(path.relative_to(snapshot))
        if path.suffix.lower() not in (".xlsx", ".xlsm", ".xls"):
            continue
        try:
            workbook = open_workbook(path)
            kind, grid = classify(workbook)
        except Exception as error:  # a damaged or foreign file: reported, not fatal
            item.unread.append({"file": rel, "error": str(error) or type(error).__name__})
            continue
        if kind == "docket":
            item.dockets.append(read_docket(grid, rel))
        elif kind == "letter":
            item.letters.append(read_letter(grid, rel))
        else:
            item.unread.append({"file": rel, "error": "not a quote letter or docket"})
        item.cells[rel] = grid.text()
    if item.item_no is None:
        # Take it from the docket, else the letter, when the folder does not say.
        for found in [d.item_no for d in item.dockets] + [x.quote_no for x in item.letters]:
            m = ITEM_NO.match(found or "")
            if m and not m["item"].isdigit():
                item.item_no, item.item_no_from = m["item"], "file"
                break
    judge(item)
    return item


def judge(item: Item) -> None:
    """Record what does not add up, and how far the item can be trusted."""
    p = item.problems
    if not item.letters:
        p.append("no quote letter")
    if not item.dockets:
        p.append("no docket")
    if not item.letters and not item.dockets:
        pdfs = [f for f in item.files if f.lower().endswith(".pdf")]
        p.append(f"only {len(pdfs)} PDF(s) to read" if pdfs else "nothing readable")
    for u in item.unread:
        p.append(f"could not read {Path(u['file']).name}: {u['error']}")
    if len(item.letters) > 1:
        p.append(f"{len(item.letters)} quote letters: which one is current?")
    for letter in item.letters:
        breaks = [b for line in letter.lines for b in line.breaks]
        if not breaks:
            p.append(f"{Path(letter.file).name}: no prices found")
        elif any(b.price is None for b in breaks):
            p.append(f"{Path(letter.file).name}: a quantity without a price")
        if item.item_no and letter.quote_no and not str(letter.quote_no).startswith(item.item_no):
            p.append(f"quote # {letter.quote_no} is not item {item.item_no}")
    for d in item.dockets:
        name = Path(d.file).name
        if not d.product:
            p.append(f"{name}: no product")
        if not (d.ect or board_of(d.product)):
            p.append(f"{name}: no board grade")
        if d.item_no and item.item_no and not d.item_no.upper().startswith(item.item_no):
            p.append(f"{name}: docket item {d.item_no} is not {item.item_no}")
        note = size_note(d.product_size, d.entered_size)
        if note:
            p.append(f"{name}: {note}")
    if not item.item_no:
        p.append("folder name has no item number")
    serious = [
        x for x in p if "could not" in x or "no prices" in x or "only" in x or "nothing" in x
    ]
    if item.letters and item.dockets and not p:
        item.confidence = "high"
    elif (item.letters or item.dockets) and not serious:
        item.confidence = "medium"
    else:
        item.confidence = "low"


def walk(snapshot: Path) -> Iterator[Item]:
    for letter_dir in sorted(p for p in snapshot.iterdir() if p.is_dir()):
        for customer_dir in sorted(p for p in letter_dir.iterdir() if p.is_dir()):
            for actualized in sorted(customer_dir.glob("Actualized*")):
                if not actualized.is_dir():
                    continue
                loose: dict[str, list[Path]] = {}
                for child in sorted(actualized.iterdir()):
                    if child.is_dir():
                        if SKIP_DIRS.match(child.name):
                            continue
                        yield build_item(
                            snapshot,
                            letter_dir,
                            customer_dir,
                            actualized,
                            list(item_files(child)),
                            child.name,
                        )
                    elif not child.name.startswith("~$"):
                        # Files straight in Actualized: grouped by the item number they start with.
                        m = ITEM_NO.match(child.name)
                        key = m["item"] if m else child.stem
                        loose.setdefault(key, []).append(child)
                for key, files in loose.items():
                    yield build_item(snapshot, letter_dir, customer_dir, actualized, files, key)


INDEX_COLUMNS = [
    "id",
    "confidence",
    "customer_folder",
    "customer_code",
    "item_no",
    "year_tag",
    "item_folder",
    "letters",
    "dockets",
    "quote_no",
    "quote_date",
    "breaks",
    "product",
    "board",
    "die",
    "plate",
    "cad",
    "problems",
]


def index_row(item: Item) -> dict[str, Any]:
    letter = item.letters[0] if item.letters else None
    docket = item.dockets[0] if item.dockets else None
    board = None
    if docket:
        board = " ".join(
            x for x in (docket.ect and f"ECT{docket.ect}", docket.flute, docket.colour) if x
        )
    return {
        "id": item.id,
        "confidence": item.confidence,
        "customer_folder": item.customer_folder,
        "customer_code": item.customer_code or "",
        "item_no": item.item_no or "",
        "year_tag": item.year_tag or "",
        "item_folder": item.item_folder,
        "letters": len(item.letters),
        "dockets": len(item.dockets),
        "quote_no": letter.quote_no if letter else "",
        "quote_date": letter.date if letter else "",
        "breaks": sum(len(line.breaks) for line in letter.lines) if letter else 0,
        "product": docket.product if docket else "",
        "board": board or "",
        "die": docket.die_ref if docket else "",
        "plate": docket.plate_ref if docket else "",
        "cad": docket.cad_ref if docket else "",
        "problems": "; ".join(item.problems),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", help="only item folders whose name contains this text")
    args = parser.parse_args(argv)
    items_dir = args.out / "items"
    items_dir.mkdir(parents=True, exist_ok=True)
    rows = []
    for item in walk(args.snapshot.expanduser()):
        if args.only and args.only.lower() not in item.item_folder.lower():
            continue
        (items_dir / f"{item.id}.json").write_text(json.dumps(asdict(item), indent=1, default=str))
        rows.append(index_row(item))
    with (args.out / "index.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=INDEX_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    counts: dict[str, int] = {}
    for row in rows:
        counts[row["confidence"]] = counts.get(row["confidence"], 0) + 1
    print(f"{len(rows)} items: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
