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

## How it works

1. **The server asks.** The handler wraps its save in `askAboutOrder`, `askAboutPurchase` or
   `askAboutQuote` (`apps/server/src/shared/AskFirst.ts`). The save runs, the record is read back,
   and if a number on it is surprising the call fails with `NeedsConfirming`, whose `question` has the
   figures. The save's transaction is rolled back, so nothing is kept. Dates need no reading back:
   `AuthenticationLive` asks about them for every save in `DatesAsked.ts`, also once it has run.
2. **The screen shows it.** `apps/web/src/rpc-client.ts` catches that error for every save, asks in one
   dialog (`components/app/is-that-right.tsx`), and on yes sends the same call again with the question
   in the `x-rl-one-said-yes` header. **Go back and change it** leaves the form as it was.
3. **The yes is for those figures.** If anything moved in between, the question is different and is
   asked again. A call without the header is refused, so no screen can skip the question by mistake.

The [Claude connector](mcp.md) gets the same refusal. It is told to show the person the figures, and
only after their yes to repeat the call with the question in `saidYesTo`, an argument that every tool
whose save may ask has.

Work no person is saving (nightly jobs, imports, seeds) is never asked.

## When you add a save

If it writes a quantity or price onto an order, PO or quote, add `NeedsConfirming` to its error in the
contract and wrap the handler's save in the matching `askAbout…`. If it dates a document that moves
money, or adds a line with a due date, add it to `DatesAsked.ts` and `NeedsConfirming` to its error.
Nothing is needed on the screen.
