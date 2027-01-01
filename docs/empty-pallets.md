# Empty pallets

Trello card 110 (https://trello.com/c/2TAdrwWl): a way to add pallet sizes, adjust the stock of
empty pallets and order more. These are the physical pallets finished goods are built on (40 x 48,
40 x 72, ...), not finished goods on pallets. See also docs/departures.md, "Empty pallets are
stocked".

## Sizes

A pallet size is a `pallet_type` reference code: items pick it (`spec_versions.pallet_type_code`)
and finished-goods pallets record it (`pallets.pallet_type_code`). **Stock, Empty pallets**
(`/stock/empty-pallets`, `listPalletSizes`, `upsertPalletSize`) lists every size once and adds,
changes and retires them. Setup, Codes still lists them as Pallet types.

The old system's import made each size twice: its code table has "4048" described "40 x 48", and
items brought "40 x 48" itself ("0"/"Any" and "1"/"Own" likewise). `merge_pallet_type_duplicates()`
(migration `20270209171350_empty_pallets.sql`) treats codes whose description is the same, spaces
and case aside, as one size: it keeps the code that reads as its description (else the active one,
else the most used, else the first), moves items, finished pallets and collection-trip pallet
counts to it, and retires the others. The old-system import runs it again after every load
(`mergePalletSizes`). `upsertPalletSize` refuses a second active code for a size already listed.

## Stocked sizes

A **stocked** size is a part (`parts.kind = 'other'`, part number PALLET and the size) with an
`empty_pallet_sizes` row: its supplier (`supplier_code`) and usual order quantity (`order_qty`).
Its minimum is the part's `min_stock` and its cost the supplier's price on file
(`supplier_part_prices`). Being an ordinary part it has lots, goods in, the stock audit, the
valuation and the minimum stock list for free, and its stock shows under Stock's Other tab. The
migration stocks every active size written as two numbers ("40 x 48"); Any, Own, CHEP and custom
sizes are not stocked. Unticking Stocked, or retiring a size, needs nothing on hand or on order.

Every change to a stocked size's count is a stock movement, so who, when, and the count before and
after are in the ledger (`stock_movements.created_by`, `stock_after`). `emptyPalletHistory` shows a
size's movements one row per save; the list shows the last count on each row.

| Change | How | Movement |
| --- | --- | --- |
| Count | Type over **On hand** (`countEmptyPallets`); refused if stock moved since the screen showed it | `adjustment`, reference "Empty pallet count"; up at the cost on file, down oldest lot first |
| Used by a booking | Book to stock, the tablet, or assembling kits (`useEmptyPallets` in `apps/server/src/shared/EmptyPalletUse.ts`): one per new finished pallet, of the pallet's size, else the item's; never below 0 | `pallet_use` out, reference the job receipt's (`WO n receipt m`) |
| Booking reversed | `StockReceipts.reverse` (`returnEmptyPallets`): what the booking took, at what it cost | `pallet_use` in, reference "… reversed" |
| Amended booking that adds a pallet | `StockReceipts.amend` when it makes a new pallet | `pallet_use` out |
| Reused | **Add reused** (`addReusedPallets`), at $0, no PO | `pallet_reuse` |
| Collected at a delivery | Counted on the delivery record by the driver or the office (`collectEmptyPallets`), at $0 ([transport.md](transport.md)) | `pallet_reuse`, reference "Collected on BOL n" |
| Collected count corrected down | The delivery record is changed; never below 0 | `adjustment` out, same reference |
| Broken or used otherwise | **Take off** (`takeOffEmptyPallets`) with the reason; never more than on hand | `adjustment`, reference "Empty pallets taken off" |
| Bought | A PO line for the size's part, received in goods in as any part | `goods_receipt` |

## Ordering

**Pallets to order** (`emptyPalletsToOrder`, `raiseEmptyPalletOrder`) sits under the list as a
component of its own (`apps/web/src/components/stock/empty-pallets-to-order.tsx`), so a page of
things to order can show it as a tab. A size is listed when on hand plus on order is short of what
its open jobs need plus its minimum; the quantity proposed (`palletsToOrderQty` in
`packages/domain/src/EmptyPallet.ts`) makes up the difference, at least the usual order. A job's
need is its quantity not yet booked to stock over its item's pallet quantity, rounded up (1 when
the item has none); sample jobs are left out. The buyer unticks or changes amounts and raises one
sundry PO per supplier, at the cost on file unless one is typed. Goods in puts the pallets in
stock.

## Pallets collected from customers

What a driver collects goes into stock at $0 and also waits for accounts, on **Finance, Customer
pallets** (`/finance/pallets`, `PalletBalances`) and under "Collected pallets to credit". Each
collection is one BOL's count by size. Accounts deal with it (`settlePalletCollection`,
`invoices.credit`) by linking a credit note of the customer's or saying why none is due; either can
be put back. A count changed afterwards, or a credit note voided, brings it back
(`pallet_credits` keeps the quantity they decided on). A cancelled BOL's collection asks for nothing,
and leaves the balance, unless it was dealt with before.

Each waiting collection says what credit is due (`creditDue`): so many pallets, at the price billed,
from which invoice. The terms bill pallets when they ship and credit them when they come back, so a
pallet earns a credit up to the number billed to the customer and not credited yet. The oldest billed
go to the oldest collected; pallets past the last one billed, or billed at nothing, earn none. A price
credit lowers what is left to give back and not how many. It is only a prompt: accounts raise the
credit note on the invoice as any other, and a collection with nothing due still waits for them to
say so.

The balance by customer has what was **billed** (pallet charge lines on invoices that are not
void, and "Pallets" typed on a manual invoice), **collected** (on BOLs), **credited** (the same lines
on credit notes; a credit note that settles a collection and has none counts as all of it) and what is
**waiting** for accounts.

## Not yet

- Custom sizes ordered for one job, with the job flagged until they are in (card point 5).
- CHEP and customer-owned pallets: counts in, out and returned. Until then they are not stocked.
- Splitting a finished pallet does not take an empty one off; only bookings do.
