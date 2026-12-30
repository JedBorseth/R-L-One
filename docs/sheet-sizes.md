# Die-cut sheet sizes

Trello card 101. How RL One names and works out the sizes of a die-cut item, and how it checks
the sheet it buys against what board suppliers can make. Staff-facing help:
`skills/rl-one/help/estimating/die-cut-sheet-sizes.md` and `supplier-sheet-limits.md`.

## The four sizes

Staff see the die size as **Finished size** and the press sheet as **Sheet size**, the words quotes
use (owner, 2026-12-30; [quoting.md](quoting.md), "Finished size and sheet size"). The code, the job
sheet and tooling POs keep the older names.

| Size | Where it is kept | Meaning |
| --- | --- | --- |
| Blank | `spec_versions.blank_width_16ths`, `blank_length_16ths` | One flat piece. Weight and packing. |
| Die size | `spec_versions.die_width_16ths`, `die_length_16ths`; the die record's `tooling.width_16ths`, `length_16ths`, `number_up` | Overall cut size of the die, all pieces included, with its number up (`number_out_deckle` × `number_out_chop`). Typed in or taken from the die, never calculated from the blank. |
| Press sheet | `spec_versions.sheet_deckle_16ths`, `sheet_chop_16ths` (the old "ordered sheet") | Die size + trim (`trim_deckle_16ths`, `trim_chop_16ths`, each ≥ 0). Feeds the machine. |
| Order sheet | `spec_versions.order_across`, `order_along`, `order_trim_width_16ths`, `order_trim_length_16ths` | What is bought: press sheet × across/along + cut-down trim. 1 × 1 and no trim orders the press sheet. |

All sizes are sixteenths of an inch, width (across, the blank's width way) × length. Width and
length never swap: the flutes run the same way on every sheet.

`spec_versions.die_cut_type` is `full`, `partial` or `features` (null when not die cut, or saved
before the card, which counts as `full`). It sets the starting trim on Edit item: full trims both
ways by the die trim on Setup (1"), partial and features none. A box with features runs on its
blank (times the number out).

## Rules (`packages/domain/src/SheetSize.ts`)

- `pressSheetFromDie(die, trim)`, `dieFromPressSheet(press, trim)`: each way, width and length.
- `orderSheetOf(press, layout)`, `pressSheetsPerOrderSheet(layout)`.
- `orderSheetsNeeded(blanks, numberUp, perOrderSheet)` = ceil(blanks ÷ number up ÷ per order
  sheet). No overs (quoting has none; the job sheet and Board to order count qty ÷ up).
- `sheetLimitMisses(sheet, limit)` and `checkSheet(sheet, limits, supplierCode)`: width against
  width limits, length against length limits; which limit is missed, which suppliers can make it.
- `suggestOrderLayouts(press, { target, trim, limits })`: layouts across × along ranked by how
  close they come to the target (40 × 48) or the target turned (48 × 40), leaving out any no
  supplier with limits can make. One press sheet per order sheet is always offered.

## Where the order sheet counts

- **Board to order / board PO** (`BoardPurchasing`): the order sheet's size, quantity over the
  number up over the press sheets per order sheet. The item's mill scores are left off when
  more than one press sheet sits across the order sheet, or it has width cut-down trim.
- **Board required, stock on order, roll demand, a job's roll plan** (`BOARD_REQUIRED`, `BOARD_LAYOUT_JSON`,
  `ORDER_SHEET_WIDTH` / `_LENGTH` and `PRESS_PER_ORDER_SHEET` in `production/rows.ts`): board is
  received, held and issued as order sheets.
- **Job sheet** (`JobSheetRepo`): the press sheet and press sheets, plus `board.orderSheet` (size,
  across, along, order sheets) when the order sheet is not the press sheet. MSF is the order
  sheets'. A die cut with a die size, or several out, is drawn on its press sheet with both
  sizes marked (`die-on-sheet.ts`; `JobSheet.die`).
- **Planning and machine limits** keep using the press sheet (`SHEET_WIDTH` / `SHEET_LENGTH`).
- An item cut from stock board runs on the stock sheet: its layout is ignored.

## Supplier sheet limits (Setup)

`supplier_sheet_limits` (one row per supplier, linked to `suppliers`) and `sheet_size_settings`
(one row: target order sheet, die trim). Both record who changed them and when. The table starts
empty; staff enter their suppliers' limits. A change applies to checks made from then on: a PO
already sent keeps the sheet it was sent with. RPCs: `getSheetSizeSetup` (signed in),
`saveSupplierSheetLimit`, `removeSupplierSheetLimit`, `saveSheetSizeSettings` (`setup.edit`).

## Left out

- A cut-down step added to the job's route when the order sheet holds more than one press sheet.
- Stock sheets are not yet checked against the press sheet with these rules.
