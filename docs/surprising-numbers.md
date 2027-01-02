# "Is that right?"

A digit too many, or a price typed in the quantity box, used to save without a word. Now a number
that is probably a slip is shown back with its figures, and saving it takes one **Yes, save it**.
Nobody is refused a big order; they are asked about it once. What nobody can mean is refused.

## What is asked about

The rule is in one place, `packages/domain/src/Surprising.ts`, for the screens and the server.

| Number | Asked about when |
| --- | --- |
| Quantity of an order or PO line | Over 10 times the most ever ordered of that item (or quoted in its price breaks), once above 5,000. With nothing on record: over 100,000 |
| Price each | Over 10 times the highest it has had. With nothing on record: over $1,000 for each of ten or more, $25,000 for fewer |
| What a line, or a price break on a quote, comes to | Over $250,000 |
| One charge (die, plates, freight) | Over $25,000 |
| A price typed on a quote | Over 10 times what the quote works out at. On a Custom quote, or one whose board has no price, the costs are often only partly in, so only the amounts for nothing on record count |
| Overs on a quote (Spoilage on a partition, and called that) | Over 50% |
| A number a sheet typed on a quote or an item (number out, number up, partitions a sheet) | Above what the sheet can physically hold: [below](#a-number-a-sheet-the-layout-cant-hold) |
| Sheets of board issued to a job | They bring it to more than twice what it is to be issued, its extra sheets included, and more than 50 over that. Counted in the job's own sheets, whatever board they are. Not asked when what it needs isn't known |
| Stock adjustments, counts and hours | Against the stock, the order or the day: asked in the form itself |
| Date of a BOL, a sales invoice, a credit, a supplier's bill or credit, a goods receipt or a payment | More than 60 days ahead, or more than a year (366 days) back |
| Due date of a new order line or PO line | Already passed |

An amendment is asked about only when it makes a figure bigger. What the line was before raises what it
is held against, but is no record by itself: a first PO line for 10 that becomes 1,200 is not asked
about. A price a quote already had is no new one when its quantity changes. Someone who may not see prices or costs is never shown one in a question.

The amounts are a few times the largest the plant's own records held when they were chosen
(December 2026), so ordinary work is never asked about and a very big order now and then is. Change them in
`SANE`, in that file.

The days are `SANE_DATE`, and the saves asked about a date are listed in
`packages/domain/src/DatesAsked.ts`. A correction sends only what changed, so a document that was
dated long ago isn't asked about again. Goods can't be received, or a payment taken, on a day still
to come: that is refused, not asked about.

What is refused outright: a quantity over 10,000,000, a price over $1,000,000, an amount over
$100,000,000, overs over 100% on a quote (`LIMITS` in `Common.ts`), and a line of $100 billion or more. The box says so and
gives the limit.

## A number a sheet the layout can't hold

Forty partitions typed where the sheet holds three makes a job ask for 25 sheets instead of 334, so it
runs short on the floor. One rule, in `packages/domain/src/quoting/over-layout.ts`, covers every place a
person can overrule the layout: partitions and their pieces (the layout, each die and the sheets to
order), die cut on a stock sheet, boxes and pads by hand, small runs, pads off a roll, custom board, a
die cutting process's own number out, and the sheets of an item (`ItemOverLayout.ts`).

- **The most a sheet holds** is the pieces in rows, side by side with no trim and a sixteenth of slack:
  all one way round, or with one block of them turned (some columns one way and the rest of the width
  the other way, and the same along the length). Seven pads 20 × 28 come off 48 × 96 so, where rows one
  way give six. It is no full search for a layout. A number typed for a partition's own layout is held
  to the room inside its die trim.
- **A die that goes on its sheet is asked about only past twice the sheet**: when its pieces' flat sizes
  come to more than two times the sheet's area (`overDie`). Shaped pieces nest inside each other's
  outline, so anything less may be a real die.
- **A Custom quote is held to the blank on its screen**: the one the box's size makes now, whatever it
  was when a sheet was last ordered to it, or the piece its die cuts. A quote that
  shows neither (style Custom, or a die-cut sheet typed by hand) is held to nothing.
- **What a Custom quote fills in is stricter than the question**: on RSC, HSC, FOL and Tray, **Cut from
  the … sheet**, **Choose from stock…** and **Take the new blank** count a plain grid, the blank's width
  across the sheet's, since a box's flutes have to run up its sides (`customOutsOnSheet`,
  `customBlankTurns`). A 20 × 28 blank on 48 × 96 fills in 6, and 7 typed isn't asked about. A slotted
  quote's typed number up is held to the same looser rule.
- One a sheet is never asked about, nor a number with no sheet size to hold it to (a laminated box's
  number out before it has a sheet). A sheeter quote has no number a sheet to type.
- **The box says so** as it is typed ("The layout fits 3 a sheet"), from `CalcResult.overLayout`. The
  item's Edit window counts a partition's whole partitions and says it in the question's words
  (`firstSheetOver`).
- **Saving asks**, once: a number already kept is not asked about when something else is saved.
- **Converting asks again**, whoever kept it and whenever: from there the floor is told that number. It
  asks only about what the ordered quantity is made with, not a die another price break would need.
- **Converting also asks about a Custom quote's old blank** (`customOldBlank`): its size, style or flute
  changed after **Suggest blank** filled the blank in, so the item would get the new size with the old
  blank. The quote keeps it, since its price was given on that sheet, and warns until somebody clicks
  **Take the new blank**.
- **Converting also asks about a blank that doesn't fit on its sheet** (`isSheetTooSmall`), on every quote
  type: one a sheet is no number anybody typed, so the rule above is silent. The quote warns of it
  before then. A box's blank keeps its direction; pads, die cut and a Custom quote's other styles may turn.
  A pad or die cut that doesn't fit the stock sheet chosen for it, and a partition's pieces, are asked
  about too; several whole partitions a sheet stay a question of the number.
- **Sheets follow what is kept**: the sheets to order, the item and the job all divide by it. A job
  sheet leaves out the drawing of a sheet that can't be cut so.

## How it works

1. **The server asks.** The handler wraps its save in `askAboutOrder`, `askAboutPurchase`,
   `askAboutQuote`, `askAboutItem` or `askAboutIssue` (`apps/server/src/shared/AskFirst.ts`). The save runs, the record is read back,
   and if a number on it is surprising the call fails with `NeedsConfirming`, whose `question` has the
   figures. The save's transaction is rolled back, so nothing is kept. Dates need no reading back:
   `AuthenticationLive` asks about them for every save in `DatesAsked.ts`, also once it has run.
2. **The screen shows it.** `apps/web/src/rpc-client.ts` catches that error for every save, asks in one
   dialog (`components/app/is-that-right.tsx`), and on yes sends the same call again with the question
   in the `x-rl-one-said-yes` header. **Go back and change it** leaves the form as it was, and nothing
   says that the save failed: messages (`ui/sonner.tsx`) and forms' refusals (`refusal.tsx`) leave out
   what somebody went back from (`stillToSay`, `lib/is-that-right.ts`). Other news in the same message
   is still said: "Received, but not issued to job 7. Issue it from the job."
3. **The yes is for those figures.** If anything moved in between, the question is different and is
   asked again. A call without the header is refused, so no screen can skip the question by mistake.

The [Claude connector](mcp.md) gets the same refusal. It is told to show the person the figures, and
only after their yes to repeat the call with the question in `saidYesTo`, an argument that every tool
whose save may ask has.

Work no person is saving (nightly jobs, imports, seeds) is never asked.

## When you add a save

If it writes a quantity or price onto an order, PO or quote, a number out onto an item, or board onto a job, add `NeedsConfirming` to its error in the
contract and wrap the handler's save in the matching `askAbout…`. If it dates a document that moves
money, or adds a line with a due date, add it to `DatesAsked.ts` and `NeedsConfirming` to its error.
Nothing is needed on the screen, as long as it says why a save failed with `describeExit` or
`describeCause`, shown in a message or a `Refusal`. When part of the work was saved before the
question, say so in the same message: "Saved line 1, but not line 2." A message that only says
"Couldn't save …" goes with the question.
