---
title: Print job sheets
summary: Print the docket the floor works from, for one job or a batch, and mark it printed.
screens: ["/production/$woNo/print", "/production/print", "/production/$woNo", "/production"]
roles: [production, shopfloor, manager, admin]
---

# Print job sheets

The job sheet (docket) is the printed sheet the operators work from. Printing it releases the
job to the floor.

## Where

- One job: open the job → **Print job sheet** (or **Reprint job sheet**).
- Many jobs: Production → Show **Job sheets to print** → tick jobs → **Print picked** (up to 50).
  They print **grouped by docket type** (all the box dockets, then laminated, and so on), so each
  coloured card goes in the printer once. To print one type at a time, pick it under **Dockets
  to print**, for example **Box dockets (4)**. The choice shows when the jobs have more than one type.
- Every job on a sales order: open the order → **Print all job sheets**
  ([below](#every-job-on-a-sales-order)).
- One job from a sales order: click the line → **Print job sheet** (Order desk, Production / Planning,
  Manager and Admin only). It opens the same print page. Anyone who can see the order can **View job
  sheet** there instead, which opens the docket beside the order and records nothing; see [A sales
  order](../sales/sales-order-record.md#a-lines-job).

Anyone who can see production can print. Only staff with `production.edit` (Order desk, Production /
Planning, Manager, Admin) record the print.

## Every job on a sales order

On the sales order, **Print all job sheets (3)** prints the sheet of every open job of the order:
the page opens, makes one PDF and opens the print dialog by itself.

- The sheets come in **line order**, not grouped by docket type. A kit's component jobs and jobs
  split off a line follow the line's own job.
- Complete and cancelled jobs are left out.
- Jobs already printed print again, as reprints. The button counts them ("3, 1 printed before");
  hover it, or read the note on the print page, for which ones.
- Every job is marked printed together as you press Print, and that releases them to the floor.
- The button isn't there when the order has no open job, or for staff who can't release jobs.

## From the shop floor tablet

On an open job, press **Print job sheet** (or **Reprint job sheet**). The sheet opens and the
print dialog opens by itself; **Back to the machine** returns to the tablet.

- The first print releases the job to the floor, so only Order desk, Production / Planning, Manager
  and Admin can print a sheet that has never been printed. An operator's button is greyed out until
  then ("Not released to the floor yet").
- Once released, operators can reprint it as often as they need.

**This device's printer.** Tablets have no printer picker of their own, so RL One remembers
the name of the printer each tablet should use, one for job sheets and one for tags. Press
**Set this device's printer** beside **Print** and type its name. After that the button says
**Pick ZZ Office printer** as a reminder of which printer to choose in the print dialog. To skip
the dialog altogether, start Chrome on the tablet with `--kiosk-printing`: it then prints
straight to the tablet's default printer.

## Steps

1. Check the **Docket layout**. It starts on the job's own docket, picked from the item. You can
   switch to Box docket, Laminated docket, Labour docket, Pad / die cut docket or Partition
   docket.
2. Tick **SEE CAD instead of the box drawing** when the CAD is the drawing to work from.
3. The page shows the job sheet as a PDF, made in the browser. Press **Print**, or **Download
   PDF** to save or email it. Each job prints on one letter page.

## What the docket shows

- Title and job barcode on the top line; customer and customer PO large under it. No logo.
- The item's [item flags](../estimating/item-flags.md), by name with their colour dots (flags
  can share a colour, and the sheet may print in black and white).
- A to-scale drawing of the finished product and its flat blank, with scores, in inches. Scores marked
  **as drawn** are listed left to right as on the drawing, which can be the other way round from the
  board PO and the item: same sheet, same scores.
  A half-slotted box is drawn with its open top and flaps on one side. When the item has no blank,
  or a partition no pieces, a dashed box says **No blank on file** or **This partition has no pieces
  on file** and the sheets say **Not known**: ask the office before cutting
  ([Complete an item with something missing](../estimating/complete-an-old-item.md)).
- A **DIE CUT** band with the die number, how many it cuts ("4 out"), where
  it is kept, the **Die size** (all the pieces together: the **Finished size** on the quote and the
  item) and the **Sheet size** with its trim. The drawing shows the die on its sheet: the pieces,
  the trim shaded round them, both sizes, and one piece's size in the first piece. A one-out die
  cut with no finished size on the item shows a 0.5″ perimeter all round its blank instead. A
  partition's die size is each of its dies'.
- **Hand holes**, when the item has them, on every docket; a laminated box's inner sleeve page says
  them too.
- A **PRINTED** band with the
  plate, where it is kept and the inks, and "See the CAD for the print". A printed box has
  PRINTED across its flat blank.
- The board: grade, sheet size (width × length), number up, sheets needed. **Number out (W × L)**
  gives the pieces across and along when they are known to fit the sheet that way; an old item that
  only says how many shows "30 from a sheet", with no layout drawn. When the board is
  bought as an **order sheet** holding several press sheets, it shows the **Press sheet** and
  **Press sheets**, then the **Order sheet** (with how many press sheets across × along) and
  the **Order sheets**, cut down first ([Die-cut sheet sizes](../estimating/die-cut-sheet-sizes.md)).
  Then their **MSF**
  (thousands of square feet), and a "Sheets received" box to write in. A board PO for the job
  shows its sheets and MSF under it. On stock board, "To issue" adds the overage stores issue
  with ("420 (+5% at issue)"); see [Issue board to a job](issue-board.md).
- When the stock sheets decided for a job make too few of it, the board block also prints **And
  its own board**: the sheets of the item's own board that make the rest.
- A box with a second component shows that component's sheets and MSF in its **Component 2**
  band, and the board's **MSF with comp. 2**. A partition shows a **Partition** band instead: how
  it is cut, each piece with how many the job makes, and each sheet with its number up, its die
  and the sheets the job takes, and the working under them ("6 partitions a sheet (3 rows of 2
  long + 4 short). 1,000 ÷ 6 = 167 sheets") so the cutter can check it. On stock sheets chosen for the job it counts the
  sheets chosen, and then its own board for the rest, as the board block does. Beside its
  pieces is a drawing of the sheet with every piece where it is cut, long pieces shaded; with a sheet
  for each kind of piece, both sheets. Pieces too small to have **Long** or **Short** written in them
  are named under the sheet instead. **Flute direction** under each drawing is the way the flutes run
  in it: when the sheet has the pieces turned, the piece's own drawing shows its flutes sideways too. A laminated box's inner sleeve page shows the sleeve board's MSF.
- A partition's sizes in millimetres are the ones it was given in (400 × 300.5 × 250 mm), not worked
  back from the nearest sixteenth.
- **Check the flute**, in a black border, when the item's style is for one flute and the board is
  another: ask the office before running it.
- The machine route with write-ins for good quantity and initials (a partition's two steps on one
  machine say which cuts the long pieces and which the short); packing with pallet tallies;
  notes only when there are any, in a black border (the item's internal notes never print).
- A step a supplier does prints as **Outwork:** with what the quote called it ("Outwork: Wax
  coating") and "Done by a supplier". It comes after the product is made and before it is packed;
  printing and laminating come first.
- Notes from the quote say what nothing else on the sheet does: count and band, extra scores, board
  the customer supplies, a partition that ships knocked down, and the millimetres of a partition
  quoted in **Metric (mm)**.
- In the footer, bottom right, a small chart of sixteenths as decimals (1/16 = .0625 to
  15/16 = .9375), for reading a tape measure against the docket's decimal inches.
- **Rush** before the title on a [rush job](job-page.md#rush-jobs).
- On a **kit**: a **Kit components** table with each component, how many go in a kit, how many the
  job needs, and where they come from (its job, its PO, or stock with the location). On a
  component's sheet, a **KIT PART** band names the kit, the kit's job, how many kits and when it is due.
- On a sample's job, **Sample 1** (its number on the item) beside the title and under **Our
  order**, and the request's notes first in the notes.

## Good to know

- A laminated box prints two pages: the outer box, then the inner sleeve.
- A long docket prints scaled down to fit one page. A batch puts each job on its own page,
  all in one PDF.
- **Print** stays greyed out until the PDF is made (a moment, longer for a big batch). Changing
  the docket layout or the CAD tick makes it again.
- The MSF counts the sheets needed with no overs, worked out as Board to order works it out,
  so it matches what a board PO for those sheets would order. Once a job is decided onto stock
  sheets, the sheets and MSF are the stock sheets chosen.
- A reprint keeps the first print date and says "Reprint".
- When a job changes after its sheet was printed (its item, quantity, due date before it starts, or
  the order line's **Exact quantity**, **Disposable pallets** or **V on flats**), or a [board
  decision](../purchasing-stock/decide-where-board-comes-from.md) puts it on stock sheets or takes it off them, the old copy is
  void, and the new sheet's footer says "Replaces the earlier copy. Job sheet printed MM/DD/YY
  is void: quantity changed from 1,000". Take the old copy off the floor.
- **Exact quantity**, **Disposable pallets** and **V on flats** print in bold under the title when
  the order line has them.
- **More** → **Mark sheet printed** on the job records the print without printing (for a sheet printed
  another way).
- Until a job's sheet is marked printed, booking it (in the office, in batch bookings or on the
  tablet) shows the warning "Job sheet not printed: book anyway?". It still books.
- Cancelled jobs are left out of a batch.
- The tablet can open a job by scanning the barcode on its sheet.
- **Check first**, at the top of a sheet, lists what doesn't agree: a die cut item with no die
  cutting step (or only machines with no **Capabilities** filled in, which it names), or a die the size of more blanks than the item says it cuts. The print page says it
  too, with **Open item**, and says when the job has no steps. Put it right, then print.
- If a band says "Die ref not on the item", "Die size: Not on the item" or "Location not recorded", fix it on the item or in
  [Dies and plates](dies-and-plates.md).
- The sheet prints the version of the item the order line is for. A new version of the item
  does not change it: [change the line's item](../sales/change-a-line-item.md) to the new
  version, then print the sheet again (it is marked not printed).
- When the item itself is changed, a job nobody has started prints the new design, and a sheet
  already printed for it is void: print it again. A job already started keeps the design it began
  with.

## Coming from the old system

Replaces the job sheet print on `PCKt001ej`. The old system had one layout; RL One has five, and
the floor's Excel docket workbooks are no longer needed.

## Related

- [The Production list](production-list.md)
- [Start a job on the tablet](floor-start-a-job.md)
- [Production tags](production-tags.md)
- [Issue board to a job](issue-board.md)
- [Linerboard combination](../estimating/linerboard-combination.md): printed in the Board box
