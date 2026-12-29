# /// script
# requires-python = ">=3.12"
# ///
"""Turn extracted quote folders into the items to load, one record per item number.

Step 3 of the quote import (docs/quote-import.md). It reads what ``extract.py`` wrote and
writes ``records.jsonl`` (one item each) and ``review.csv`` (the same, one row each, for a
person to look through), without touching a database:

    uv run tools/quote-import/prepare.py --extracted ~/rl-quote-import/extracted \\
        --out ~/rl-quote-import/prepared

A folder can hold several items (a top and a tray, ZZW138A and ZZW138B): each docket is
its own item, and the quote letter's prices go to the item a letter line names. A folder
without a docket is one item, from its letter. Scope: every high-confidence folder, and
medium or low ones only when the folder's name ends in the ``--year`` given (2026).

``--fills`` adds what Claude read from the same files for items with gaps (step 3b): a fill's
values replace the script's, its notes become a problem to check, and the item is at most
medium confidence. Fills are JSON files, one per item number; see docs/quote-import.md.

What can only be settled against RL One (the customer, style, board, whether the item exists)
is left to the loader, ``pnpm import:quotes``.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

PREPARE_VERSION = 1

ITEM_NO = re.compile(r"^(?P<item>[A-Z][A-Z0-9]*?\d+[A-Z]?)(?=$|[\s\-_.,(])")
PART_NO = re.compile(r"\bP/?N[:#\s-]*([A-Z0-9][A-Z0-9.\-]{2,})", re.IGNORECASE)
BOARD = re.compile(
    r"\bECT?\s*(?P<ect>\d{2})\s*(?P<flute>BC|EB|DW|SW|CC|[ABCEF])?\b\s*(?P<colour>kraft|white)?",
    re.IGNORECASE,
)

# What a letter's price heading says the price is per. Anything else is each.
PER_THOUSAND = re.compile(r"(/\s*m\b|\bper\s*m\b|\bprice\s*m\b|per\s*1000|/\s*1000)", re.I)
PER_CASE = re.compile(r"case", re.I)


@dataclass
class Break:
    quantity: int
    price: float | None
    currency: str


@dataclass
class PriceEntry:
    priced_on: str
    quantity: int
    price: float
    currency: str
    increase_pct: float | None


@dataclass
class Record:
    item_no: str
    item_no_from: str
    folder_id: str
    confidence: str
    customer_folder: str
    customer_name: str
    customer_code: str | None
    actualized_note: str
    item_folder: str
    year_tag: int | None
    source_file: str
    # The quote letter the prices came from, when source_file is the docket.
    letter_file: str | None
    files: list[str]
    description: str
    customer_ref: str
    docket_type: str | None
    box_type: str | None
    style_no: int | None
    ect: str | None
    flute: str | None
    colour: str | None
    # Inches, length x width x depth as the product line gives them (depth 0 for a pad).
    size: list[float]
    die_ref: str | None
    plate_ref: str | None
    cad_ref: str | None
    print_colours: str | None
    out_per_sheet: int | None
    stock_sheet_no: str | None
    partition_layout: str | None
    quote_no: str | None
    quote_date: str | None
    price_unit: str
    breaks: list[Break] = field(default_factory=list)
    history: list[PriceEntry] = field(default_factory=list)
    attn: list[str] = field(default_factory=list)
    letter_notes: list[str] = field(default_factory=list)
    docket_comments: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    prepare_version: int = PREPARE_VERSION


def price_unit(header: str) -> str:
    """A reference code of kind 'unit': THO per thousand, CAS per case, else EAC each."""
    if PER_THOUSAND.search(header or ""):
        return "THO"
    if PER_CASE.search(header or ""):
        return "CAS"
    return "EAC"


# "10 x 8 x 6", "19+1/2 x 13-1/8\"", "1211mm x 1016": sizes as the letters write them.
_DIM = r"(?:\d+(?:\.\d+)?(?:\s*[-+ ]\s*\d+/\d+)?|\d+/\d+)"
_GAP = r"\.?\s*(?:\"|”|''|mm)?\s*[xX×]\s*"
SIZE = re.compile(rf"(?<![\d./+])(?<!\d-)({_DIM}){_GAP}({_DIM})(?:{_GAP}({_DIM}))?")


def inches(text: str) -> float:
    """A side as a letter writes it: 14.25, 14+1/4, 14-1/4, 14 1/4 or 3/4."""
    total = 0.0
    for part in re.split(r"[-+\s]+", text.strip()):
        top, _, bottom = part.partition("/")
        total += float(top) / float(bottom) if bottom and float(bottom) else float(top)
    return total


def size_of(text: str) -> list[float]:
    m = SIZE.search(text or "")
    return [] if not m else [inches(g) for g in m.groups() if g is not None]


# "32C Kraft", "23B": a grade with its flute written straight after it.
BOARD_SHORT = re.compile(
    r"(?<![\d.x])(?P<ect>\d{2})(?P<flute>BC|DW|EB|CC|[BCE])\b\s*(?P<colour>kraft|white)?",
    re.IGNORECASE,
)


def board_of(text: str) -> dict[str, str]:
    m = BOARD.search(text or "") or BOARD_SHORT.search(text or "")
    if not m:
        return {}
    flute = (m["flute"] or "").upper()
    flute = {"DW": "BC", "SW": ""}.get(flute, flute)
    return {"ect": m["ect"], "flute": flute, "colour": (m["colour"] or "").title()}


def docket_item_no(text: str | None) -> str | None:
    """The item number a docket's "Item #" starts with. A letter after a space is part of the
    number only when it stands alone: "ZZW138 A" is ZZW138A, but "ZZW59 U-Pad" is ZZW59."""
    m = re.match(r"\s*([A-Z]+)\s*(\d.*)", (text or "").upper())
    if not m:
        return None
    tail = re.sub(r"^(\d+)\s+([A-Z])(?=$|\s)", r"\1\2", m[2])
    found = ITEM_NO.match(m[1] + tail)
    return found["item"] if found else None


MEDIUM = re.compile(r"(\d{2,3})\s*#?\s*med", re.IGNORECASE)


def sizes_in(text: str) -> list[list[float]]:
    """Every size in the text, smallest side first. Not a pallet's ("Pallet 25 x 104"), nor
    score positions ("5 x 11.75 x 5.125 x 11.75 x 5")."""
    return [
        sorted(inches(g) for g in m.groups() if g)
        for m in SIZE.finditer(text)
        if not re.search(r"(pallet|scores? at)\W*$", text[: m.start()], re.IGNORECASE)
        and not re.match(r"\s*[xX×]\s*\d", text[m.end() :])
    ]


def same_size(a: list[float], b: list[float]) -> bool:
    """The same size, whichever way round it is written; one of them may be in millimetres."""

    def close(x: list[float], y: list[float], tolerance: float) -> bool:
        return all(abs(p - q) <= tolerance for p, q in zip(x, y, strict=True))

    return (
        close(a, b, 0.02)
        or close([v / 25.4 for v in a], b, 0.07)
        or close(a, [v / 25.4 for v in b], 0.07)
    )


def boards_in(text: str) -> list[dict[str, str]]:
    # "ZZW25B" is an item number, not 25 B board.
    short = [m for m in BOARD_SHORT.finditer(text) if not text[: m.start()][-1:].isalnum()]
    return [board_of(m.group(0)) for m in [*BOARD.finditer(text), *short]]


def disagreements(docket_text: str, letter_text: str) -> list[str]:
    """What the docket and the quote letter both state and state differently. A letter can
    quote several products, so it disagrees only when nothing on it matches the docket."""
    out = []

    def differ(what: str, docket: str, letter: list[str]) -> None:
        out.append(
            f"the docket and the quote letter disagree on the {what}: docket {docket}, "
            f"letter {' or '.join(dict.fromkeys(letter))}"
        )

    def written(size: list[float]) -> str:
        return " x ".join(f"{v:g}" for v in size)

    # A partition's letter often gives the size of a cell or of the box around it.
    partition = re.search(r"partition|\bcell\b", docket_text, re.IGNORECASE)
    docket_sizes = [] if partition else sizes_in(docket_text)[:1]
    for size in docket_sizes:
        # A flat size against a box's three is a blank against a box, not a difference.
        others = [s for s in sizes_in(letter_text) if len(s) == len(size)]
        if others and not any(same_size(size, s) for s in others):
            differ("size (smallest side first)", written(size), [written(s) for s in others])
    docket_board, letter_boards = board_of(docket_text), boards_in(letter_text)
    if docket_board and letter_boards:

        def fits(b: dict[str, str]) -> bool:
            flutes = {docket_board["flute"], b["flute"]} - {""}
            return b["ect"] == docket_board["ect"] and len(flutes) < 2

        if not any(fits(b) for b in letter_boards):
            differ(
                "board",
                f"ECT{docket_board['ect']} {docket_board['flute']}".strip(),
                [f"ECT{b['ect']} {b['flute']}".strip() for b in letter_boards],
            )
    docket_medium, letter_medium = MEDIUM.findall(docket_text), MEDIUM.findall(letter_text)
    if docket_medium and letter_medium and not set(docket_medium) & set(letter_medium):
        differ("medium upgrade", f"{docket_medium[0]}med", [f"{m}med" for m in letter_medium])
    return out


def latest(letters: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The current letter: the newest date, then the one with the most prices."""
    if not letters:
        return None

    def key(letter: dict[str, Any]) -> tuple[str, int]:
        prices = sum(1 for line in letter["lines"] for b in line["breaks"] if b["price"])
        return (letter.get("date") or "", prices)

    return max(letters, key=key)


def words_of(line: dict[str, Any]) -> set[str]:
    return {w.upper() for text in line["item"] for w in re.split(r"[\s,/&()]+", str(text)) if w}


def named_items(line: dict[str, Any], letters: str) -> set[str]:
    """Item numbers with the folder's letters that a letter line names (ZZW27A, ZZW27B)."""
    if not letters:
        return set()
    return {w for w in words_of(line) if ITEM_NO.fullmatch(w) and re.match(rf"{letters}\d", w)}


def line_owner(line: dict[str, Any], item_nos: list[str]) -> str | None:
    """The item a letter line names in its item column, if it names exactly one."""
    named = [n for n in item_nos if n.upper() in words_of(line)]
    return named[0] if len(named) == 1 else None


def breaks_and_history(
    lines: list[dict[str, Any]], letter: dict[str, Any]
) -> tuple[list[Break], list[PriceEntry], list[str]]:
    problems: list[str] = []
    by_qty: dict[int, Break] = {}
    history: dict[tuple[str, int], PriceEntry] = {}
    for line in lines:
        for b in line["breaks"]:
            qty = b["quantity"]
            if not isinstance(qty, int | float) or qty <= 0 or qty != int(qty):
                problems.append(f"quantity {qty!r} is not a whole number")
                continue
            qty = int(qty)
            currency = b["currency"] or "CAD"
            if qty in by_qty:
                problems.append(
                    f"quantity {qty} is priced twice on the letter: several products? "
                    "Only the first is loaded"
                )
                continue
            by_qty[qty] = Break(quantity=qty, price=b["price"], currency=currency)
            for h in b["history"]:
                if isinstance(h["price"], int | float) and h["price"] > 0:
                    inc = h["increase"]
                    history[(h["date"], qty)] = PriceEntry(
                        priced_on=h["date"],
                        quantity=qty,
                        price=round(float(h["price"]), 4),
                        currency=currency,
                        increase_pct=round(inc * 100, 2) if isinstance(inc, int | float) else None,
                    )
            # The letter's own date prices the current column, when no dated column does.
            date = letter.get("date")
            if date and isinstance(b["price"], int | float) and b["price"] > 0:
                newest = max((d for d, q in history if q == qty), default="")
                if newest < date and not any(
                    abs(e.price - b["price"]) < 1e-6 for (d, q), e in history.items() if q == qty
                ):
                    history[(date, qty)] = PriceEntry(
                        priced_on=date,
                        quantity=qty,
                        price=round(float(b["price"]), 4),
                        currency=currency,
                        increase_pct=None,
                    )
    breaks = [by_qty[q] for q in sorted(by_qty)]
    if len(breaks) > 10:
        problems.append(f"{len(breaks)} quantities: RL One keeps 10, the 10 smallest are loaded")
        breaks = breaks[:10]
    entries = sorted(history.values(), key=lambda e: (e.priced_on, e.quantity))
    return breaks, entries, problems


def records_for(item: dict[str, Any]) -> list[Record]:
    letter = latest(item["letters"])
    dockets = item["dockets"]
    folder_problems = list(item["problems"])
    out: list[Record] = []

    # One item per docket item number; several dockets for one number: the newest order.
    by_no: dict[str, dict[str, Any]] = {}
    for d in dockets:
        # "For ZZW6C": the box another item is packed in, not an item that was quoted.
        if re.match(r"\s*for\s", d.get("item_no") or "", re.IGNORECASE):
            continue
        m = ITEM_NO.match(Path(d["file"]).name)
        no = docket_item_no(d.get("item_no")) or (m["item"] if m else item["item_no"])
        if not no:
            continue
        if no not in by_no or (d.get("order_date") or "") > (by_no[no].get("order_date") or ""):
            by_no[no] = d
    # Items the letter prices on their own lines, with or without a docket.
    letters = re.match(r"[A-Z]+", item["item_no"] or "")
    if letter and letters:
        for line in letter["lines"]:
            if line["breaks"]:
                for no in named_items(line, letters.group(0)):
                    by_no.setdefault(no, {})
    if not by_no and item["item_no"]:
        by_no[item["item_no"]] = {}

    item_nos = sorted(by_no)
    lines_for: dict[str, list[dict[str, Any]]] = {n: [] for n in item_nos}
    unassigned = []
    if letter:
        for line in letter["lines"]:
            if not line["breaks"]:
                continue
            owner = line_owner(line, item_nos)
            if owner is None and len(item_nos) == 1:
                owner = item_nos[0]
            if owner is None:
                unassigned.append(line)
            else:
                lines_for[owner].append(line)

    for no in item_nos:
        d = by_no[no]
        problems = [p for p in folder_problems if not p.startswith("no docket") or not d]
        if not d and dockets:
            problems.append("no docket for this item: read from the quote letter only")
        lines = lines_for[no]
        breaks, history, price_problems = (
            breaks_and_history(lines, letter) if letter else ([], [], [])
        )
        problems += price_problems
        if letter and not lines:
            problems.append(
                "the letter's prices could not be matched to this item"
                if unassigned
                else "no prices on the letter for this item"
            )
        product = d.get("product") or ""
        letter_text = " ".join(
            str(t) for line in lines for t in (line["item"] + line["specification"])
        )
        description = product or letter_text[:120]
        board = board_of(product) or board_of(letter_text)
        size = d.get("product_size") or size_of(product) or size_of(letter_text)
        # The docket's grade only when it reads as one (32, 24pt); else the product line's.
        docket_ect = str(d.get("ect") or "")
        docket_ect = docket_ect if re.fullmatch(r"\d{2}(pt)?", docket_ect, re.I) else ""
        pn = PART_NO.search(product) or PART_NO.search(letter_text)
        usd = any(b.currency == "USD" for b in breaks)
        if usd:
            problems.append("priced in US dollars: the item's prices are left empty, see history")
        confidence = item["confidence"]
        # One item: the whole letter is about it, unpriced lines too. Several: its own lines.
        about = letter["lines"] if letter and len(item_nos) == 1 else lines
        about_text = " ".join(str(t) for x in about for t in (x["item"] + x["specification"]))
        differences = disagreements(product, about_text)
        problems += differences
        if confidence == "high" and (differences or (letter and not lines)):
            confidence = "medium"
        out.append(
            Record(
                item_no=no,
                item_no_from=item["item_no_from"] if no == item["item_no"] else "file",
                folder_id=item["id"],
                confidence=confidence,
                customer_folder=item["customer_folder"],
                customer_name=item["customer_name"],
                customer_code=item["customer_code"],
                actualized_note=item["actualized_note"],
                item_folder=item["item_folder"],
                year_tag=item["year_tag"],
                source_file=d.get("file") or (letter["file"] if letter else item["files"][0]),
                letter_file=letter["file"] if letter and d.get("file") else None,
                files=item["files"],
                description=description.strip(),
                customer_ref=pn.group(1) if pn else "",
                docket_type=d.get("docket_type"),
                box_type=d.get("box_type"),
                style_no=d.get("style_no"),
                ect=docket_ect or board.get("ect") or None,
                flute=(d.get("flute") if docket_ect else board.get("flute")) or None,
                colour=(d.get("colour") if docket_ect else board.get("colour")) or None,
                size=[float(x) for x in size],
                die_ref=d.get("die_ref"),
                plate_ref=d.get("plate_ref"),
                cad_ref=d.get("cad_ref"),
                print_colours=d.get("print_colours"),
                out_per_sheet=d.get("out_per_sheet"),
                stock_sheet_no=d.get("stock_sheet_no"),
                partition_layout=d.get("partition_layout"),
                quote_no=letter["quote_no"] if letter else None,
                quote_date=letter["date"] if letter else None,
                price_unit=price_unit(letter["price_header"]) if letter else "EAC",
                breaks=breaks,
                history=history,
                attn=letter["attn"] if letter else [],
                letter_notes=letter["notes"] if letter else [],
                docket_comments=d.get("comments") or [],
                problems=problems,
            )
        )
    return out


# A fill whose prices are per pound or per foot: RL One has no such unit, so they are not loaded.
UNLOADABLE_UNIT = re.compile(r"per\s*(pound|lb|foot|ft)\b|/\s*(lb|ft)\b|\$/lb", re.I)
STALE_PRICE_PROBLEMS = ("the letter's prices could not be matched", "no prices on the letter")
USD_PROBLEM = "priced in US dollars: the item's prices are left empty, see history"


def apply_fill(r: Record, fill: dict[str, Any]) -> None:
    """Put what Claude read from the item's files over what the script read."""
    for key in ("description", "ect", "flute", "colour", "quote_date"):
        if fill.get(key):
            setattr(r, key, str(fill[key]))
    if fill.get("size"):
        r.size = [float(x) for x in fill["size"]]
    if fill.get("style"):
        r.style_no = int(fill["style"])
    notes = str(fill.get("notes") or "").strip()
    breaks = fill.get("breaks") or []
    if breaks and (not fill.get("price_unit") or UNLOADABLE_UNIT.search(notes)):
        r.problems.append("Claude found prices in a unit RL One has no code for: not loaded")
        breaks = []
    if breaks:
        r.price_unit = fill["price_unit"]
        new = [
            Break(quantity=int(b["quantity"]), price=float(b["price"]), currency=b["currency"])
            for b in sorted(breaks, key=lambda b: b["quantity"])
            if b.get("quantity") and b.get("price")
        ][:10]
        if [(b.quantity, b.price, b.currency) for b in new] != [
            (b.quantity, b.price, b.currency) for b in r.breaks
        ]:
            # The script's prices were wrong or missing, and so was the history read with them.
            r.breaks = new
            r.history = (
                [
                    PriceEntry(r.quote_date, b.quantity, round(b.price, 4), b.currency, None)
                    for b in new
                ]
                if r.quote_date
                else []
            )
        r.problems = [p for p in r.problems if not p.startswith(STALE_PRICE_PROBLEMS)]
    r.problems = [p for p in r.problems if p != USD_PROBLEM]
    if any(b.currency == "USD" for b in r.breaks):
        r.problems.append(USD_PROBLEM)
    files = ", ".join(fill.get("filled_from") or []) or "the item's files"
    r.problems.append(
        f"filled in by Claude from {files}: {notes}"
        if notes
        else f"filled in by Claude from {files}"
    )
    if r.confidence == "high":
        r.confidence = "medium"


def in_scope(item: dict[str, Any], year: int) -> bool:
    return item["confidence"] == "high" or item["year_tag"] == year


REVIEW_COLUMNS = [
    "item_no",
    "confidence",
    "customer_folder",
    "customer_code",
    "item_folder",
    "description",
    "size",
    "board",
    "style",
    "die",
    "plate",
    "cad",
    "quote_date",
    "price_unit",
    "breaks",
    "history",
    "problems",
    "source_file",
]


def review_row(r: Record) -> dict[str, Any]:
    return {
        "item_no": r.item_no,
        "confidence": r.confidence,
        "customer_folder": r.customer_folder,
        "customer_code": r.customer_code or "",
        "item_folder": r.item_folder,
        "description": r.description,
        "size": " x ".join(f"{v:g}" for v in r.size),
        "board": " ".join(x for x in (r.ect and f"ECT{r.ect}", r.flute, r.colour) if x),
        "style": " ".join(str(x) for x in (r.box_type, r.style_no) if x),
        "die": r.die_ref or "",
        "plate": r.plate_ref or "",
        "cad": r.cad_ref or "",
        "quote_date": r.quote_date or "",
        "price_unit": r.price_unit,
        "breaks": "; ".join(
            f"{b.quantity} @ {b.price if b.price is not None else '?'}"
            + (" USD" if b.currency == "USD" else "")
            for b in r.breaks
        ),
        "history": "; ".join(
            f"{h.priced_on} {h.quantity} @ {h.price}"
            + (f" (+{h.increase_pct:g}%)" if h.increase_pct else "")
            for h in r.history
        ),
        "problems": "; ".join(r.problems),
        "source_file": r.source_file,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--extracted", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--year", type=int, default=2026)
    parser.add_argument("--fills", type=Path, help="folder of Claude's fills, <item_no>.json")
    args = parser.parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)
    records: list[Record] = []
    for path in sorted((args.extracted / "items").glob("*.json")):
        item = json.loads(path.read_text())
        if in_scope(item, args.year):
            records.extend(records_for(item))
    # The same item number from two folders: keep the newest quote, say so on both.
    seen: dict[str, Record] = {}
    for r in records:
        other = seen.get(r.item_no)
        if other is None or (r.quote_date or "") > (other.quote_date or ""):
            if other is not None:
                r.problems.append(f"also in folder {other.item_folder!r} (older, not loaded)")
            seen[r.item_no] = r
        else:
            other.problems.append(f"also in folder {r.item_folder!r} (older, not loaded)")
    kept = sorted(seen.values(), key=lambda r: r.item_no)
    if args.fills:
        fills = {p.stem: json.loads(p.read_text()) for p in args.fills.glob("*.json")}
        used = 0
        for r in kept:
            if r.item_no in fills:
                apply_fill(r, fills[r.item_no])
                used += 1
        print(f"{used} of {len(fills)} fills applied")
    with (args.out / "records.jsonl").open("w") as handle:
        for r in kept:
            handle.write(json.dumps(asdict(r), default=str) + "\n")
    with (args.out / "review.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=REVIEW_COLUMNS)
        writer.writeheader()
        writer.writerows(review_row(r) for r in kept)
    counts: dict[str, int] = {}
    for r in kept:
        counts[r.confidence] = counts.get(r.confidence, 0) + 1
    print(f"{len(kept)} items: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
