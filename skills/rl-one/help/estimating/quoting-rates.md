---
title: Quoting rates and settings
summary: The settings every quote shares (wages, exchange rate from the Bank of Canada, overs, validity, minimum order, pallet prices, the closing and terms printed on quotes, follow-up, approval) and each quote type's rate table (machines, margins, flute allowances).
screens: ["/setup/quoting-rates"]
roles: [manager, admin, estimating]
---

# Quoting rates and settings

What the quote engine prices with: first the settings every quote type shares, then a rate table
per quote type. Item costing and recosts use the same rates.

## Where

Setup → Machines and rates → **Quoting rates**. Needs `setup.view` to open and `costs.view` to see
anything ("Quoting rates are costs" otherwise). Changing the rate tables needs `rates.edit`
(Quoting, Manager, Admin). Changing the quoting settings above them (the approvers and the printed
terms among them) needs `setup.edit` (Manager, Admin); without it the settings show but can't be
changed.

## Quoting settings

Shared by every quote type; new prices use them as soon as you click **Save settings**.

| Group | Fields |
| --- | --- |
| Benefits on wages | Added to every wage rate to give the burdened labour cost per hour. |
| Currency and costing | **Follow the Bank of Canada daily rate** (see below), **FX US$ → CA$** (CA$ per US$ when buying from a US$ price book), **Buffer on the bank's rate** (a % added to the bank's rate; see below), **US$ selling divisor** (CA$ price ÷ this = the US$ price on a quote, and on orders for customers on US dollars, which keep the divisor of the day they were entered: [Orders in US dollars](../sales/orders-in-us-dollars.md); always typed in, with the bank's latest rate shown under it for reference; a quote can use its own), **Overhead** (on labour, custom quotes), **Overs** (extra sheets; RL uses 0), **Near break** (offer a quantity within this % of a cheaper board tier), **Price breaks by MSF** (the bands a quote priced by sq ft starts with: 5, 10, 25, 50 and 100). |
| Customer's quote | **Valid for**, **Over or under** (how far quantities may run over or under an order, printed on acknowledgements), **Minimum order value** (each quantity break is billed at least this; 0 = none), **Print an approval line** (off: customers send a PO instead), **Print "Prices are valid until …" with the terms** (turn it off when your terms already say so). |
| US$ price per pallet | Under Pallet prices: what a pallet costs on [orders in US dollars](../sales/orders-in-us-dollars.md), in US dollars. Blank converts the item's Canadian price at the order's rate. An item with no pallet charge still has none, a price typed on the order wins, and orders already entered keep theirs. Needs `prices.view`. |
| Pallet prices | What each pallet costs the customer, by name (Standard, Oversize…), with its **Size** (e.g. 40 × 48) and the **Default** a new quote starts at. Up to 12. The standard is a 40 × 48 pallet at $12, the default, so every new quote charges it until staff change it on the quote. While the default has no price, new quotes have no pallet charge. Changing one here changes no quote, item or order already made; **Apply to items** does that for items (below). Needs `prices.view`. |
| Quote terms | **Closing (printed above the terms)** and **Terms**: see below. |
| Starting margins by customer type | Where a new quote's margin starts for customers of a **Classification** (end user, distributor…), for one quote type or every type. A row for one type goes before the one for every type. Empty to begin with: a quote then starts at its rate table's margin. Quotes already made keep theirs. Needs `prices.view`. |
| Follow-up | **Follow up after** (working days, Mon–Fri, after a quote is sent; 0 raises no task), **Second follow-up after** (default 10; must be more than the first; 0 for none) and the **Task type** of the CRM tasks. |
| Approval | **Approval required** (Every quote / Off), **Auto-approve under** (small quotes approve themselves), **Minimum margin** (a quote with any margin under it needs approval whatever it is worth; 0 = no minimum), and the **Approvers** (add each by email). With nobody named, nothing needs approval. A warning shows under an approver who can't approve: they need the Quoting, Manager or Admin role, and to have signed in. |

## Giving existing items the pallet charge

Items imported from the old system and from old quotes often have no pallet charge, so their
orders bill no pallets. **Apply to items**, under the pallet prices, gives existing items the
default pallet price in one go:

1. Set the default's price (the standard is $12) and **Save settings** first. The button waits
   while the pallet prices have unsaved changes.
2. Click **Apply to items** and pick which items:
   - **Only items with no pallet charge** (the default): items that are free or have another
     price keep it.
   - **All items**: every item takes the default, including free ones and other prices.
3. The dialog says how many items each choice changes, and how many already charge the default.
   Click **Change *n* items** to apply it.

It changes the item only, every version that is not dead, so new orders charge it. Order lines
already entered keep their price, invoices stay as they are, and archived items are left alone.
Each item's **History** shows the change and who made it. Needs `setup.edit` and `prices.edit`
(Manager, Admin).
To change one item, use **Price per pallet** on the item.

## Quote terms

The end of every [customer's copy of a quote](quote-customers-copy.md): the **Closing** (a line
inviting questions and the sign-off, with the name and title of whoever signs) and the
**Terms**. Paste or type them as they should read, then **Save settings**:

- each line prints on a line of its own, in one column, and is never split across a column or
  a page;
- a blank line starts a new paragraph;
- a line starting with its own number or bullet (`1.`, `a)`, `-`, `•`) keeps it, with the text
  lined up after it;
- a short first line with "terms" in it, on its own above a blank line, prints as the heading in
  place of "Terms".

**How it prints**, beside the boxes, shows the result as you type. The copy adds "Prices are
valid until *date*" after the terms by itself (from **Valid for**; a switch turns it off), and
keeps a closing line of thanks in its own paragraph last. Long terms run onto a second
page. Leave the closing or the terms blank to print none.

Saving new terms changes drafts and quotes sent from then on. A quote already sent reprints with the
terms it was sent with, and one quote can have
[terms of its own](quote-customers-copy.md#terms-for-one-quote).
**Edit terms and closing** on a customer's copy opens this section (Manager, Admin).

## The exchange rate from the Bank of Canada

With **Follow the Bank of Canada daily rate** on (the default), **FX US$ → CA$** is the Bank of
Canada's daily US dollar rate plus the **Buffer on the bank's rate**: RL One fetches the bank's rate
every business day and the field can't be typed in. RL never buys US dollars at the bank's own rate,
so the buffer adds a cushion: with 2%, the bank's 1.4449 becomes a buying rate of 1.4738. 0 (the
default) uses the bank's rate exactly; the buffer can be 0 to 20%. A line above the fields shows the
sum, for example "Bank of Canada 1.4449 (12/17/26) + 2% buffer = **1.4738** buying rate". Under the
rate, "Bank of Canada rate for *date* · updated *date and time*" says which day's rate it is and
when RL One last fetched it ("No Bank of Canada rate fetched yet." before the first). A new buffer
applies as soon as you save. **Check now** (`rates.edit`) fetches the latest rate straight away
(save or discard your changes first); if the bank can't be reached, a message says so and the rate
stays as it was.

Turn the switch off and **Save settings** to type in your own rate; it then stays as typed and
the buffer does nothing. Turning it back on and saving puts the bank's latest rate plus the
buffer back. The **US$ selling divisor** never follows the bank: it is your selling rate, set by
hand.

These two rates are where a new quote **starts**. Each quote saves the rates it was priced with
and keeps them, so a quote prices the same when it is opened, printed or sent later, even after
the rates here change; the person quoting can change either on the quote itself
([The quote editor](quote-editor.md#exchange-rates)). Item costing without a quote uses the
rates here.

## Rate tables

One card per rate table: the box types share one (Slotted boxes, Pads, Trays, 5-panel wraps,
Specialty boxes, Die cut), Laminated and Custom laminated share the Laminated card, and
Partitions, Sheeter & laminating, Kitted and Custom have their own. A card marked **Starting figures** holds nothing of your own yet. On any card, a
figure nobody has entered says "starting figure" under it, and the line at the top counts how many
are left: **Show the next one** goes to each in turn. Each card has **Save**, **Discard** and **Reset to defaults**.
If somebody else saved the same card while you were changing it, yours is refused so theirs isn't
lost: click **Discard** to see it, then make your change again.

A box marked red holds something it can't take (0 days, a minus, letters): put it right before
saving. Leaving the page with changes not saved asks first.

A Custom quote's steps offer more than the Custom table: the box table's machines too (AOpack,
Guillotine, Jumbo, Sheeter, Laminator…), at the box table's rates, and then any other active
machine on Setup › Machines, at its rate there. Enter each rate once, where it lives; don't add a
box machine to the Custom table as well. A machine with no rate shows as **no rate yet**, and a
quote that uses it warns that the price leaves it out.

On the Custom table, a work centre of kind **Outside** also takes the **Outside process**: a won
custom quote's step on it then goes on the item's route as outwork. It needs both the process and an
**RL One machine**: with either missing the table says so, and so does a quote that uses it.

**RL One machine**, on every table, is picked from the active machines on Setup › Machines. One
saved before that isn't there any more says "is not an active machine in Setup": pick another.
A machine left blank is asked for when a quote with that step is
[converted](convert-a-quote.md), and the one picked is saved here. Converting never changes one that
is already set.

### Rates that start on a date

A supplier's new chipboard or roll price, or a wage increase, often starts on a day to come:

1. Type the new figures on the card.
2. Click **Save for a date…**, pick **Start on** and click **Save for this date**.

Quotes use today's rates until then and the new ones from that day; nobody has to do anything on the
day. The card lists what waits ("2 changes start on 2/1/27"): **Open and edit** shows it, to change
the figures (**Save**) or the day (**Change date…**), **Today's rates** goes back, and **Remove**
drops it. Only the figures you changed wait, so other changes to the card meanwhile are kept.

### What it affects

**What it affects** on a card lists the items and open quotes whose margin falls under the minimum
margin (or a target you type) at the prices they sell at now, worst first. With figures typed and not
saved it answers for those, so you can look before you save; with waiting rates open, for those;
otherwise for the last change to the card. It changes nothing. Needs `prices.view`.

The box table holds:

- **Machines**: a row per machine with its speed (DW pcs / hr), its rates (Total $/h, Set-up $), and the
  **RL One machine** it is. Naming the machine is what lets a won quote's route, and an item's
  costing, land on real machines.
- **Small runs, waste and freight**: handling, waste, what a small run's board price is multiplied by
  when its supplier's book has no small-order price, and the pallet and truck sizes used to work
  out quantity per pallet and per truck. **Bundle qty, boxes** and **Bundle qty, flat** are the
  bundle quantity a box quote uses when its own is blank (0 = not bundled): boxes start at none,
  flat work at 25. The worked-out quantity per pallet rounds down to whole bundles.
- **Margin, printing and extras**: the handholes and count & band every quote type can tick, **Starting gross profit**, the margin new box
  quotes and item costing start from, and **Custom ink set-up, each**: $ for each custom ink colour
  on a quote, spread over the run like other set-up. 0 charges nothing.
- **Die cut**: gap between pieces (0 = common-line), **Trim, both sides together** (1" to start: what
  a new die cut quote's sheet size has over its finished size), the stripping machine.
- **Flute allowances**: per flute, the inches added to each inside Length, Width and Depth per
  panel, and the caliper. To add a flute that isn't there, type it in **Another flute** and click
  **Add flute**; it starts with C's figures (BC's for double wall), so change them to its own, then
  **Save**. **Remove** takes off one you added. Until a flute is here, a quote on it uses C's (or
  BC's) allowances and warns.

The Partitions card holds its machines, rates, chipboard prices, cell types and **Partition
pallets**:

- **Chipboard roll widths** and **Longest sheet off the roll**: pads on roll stock use them too. Their price per
  ton and weight are the stock listed on the Sheeter & laminating card.
- **Air cell width**: how wide an air cell starts on a quote (0.5").
- **Partitions in a bundle**: the bundle quantity a new partition quote starts with, a multiple
  of 5 (15 to start).
- **Stock sheet spoilage**: the percentage added to the stock sheets a partition orders (5 to
  start). Custom sheets and chipboard rolls add none, and it is not priced.
- **Die trim, both sides together**: the trim round a partition's die (1" to start), so a die cut
  sheet is 1" bigger each way than its die. A quote can change it.
- **Collapsed: boards per piece**: how thick an assembled partition is folded flat: (long + short
  pieces) × this × the board caliper. 1 means the pieces lie flat on one another. Partitions use
  the box table's pallet size, overhang and stack height.

## Good to know

- New US$ purchase orders fill in their exchange rate from the same Bank of Canada rate
  ([Raise a purchase order](../purchasing-stock/raise-a-purchase-order.md)).

- Changing the exchange rates here changes no quote already made: each keeps its own.
- Saved quotes keep their prices until recalculated; items keep theirs until
  [recosted](recost-items.md).
- A row that names an RL One machine takes that machine's hourly rates, crew, set-up and run speed
  from Setup › Machines once the machine has an hourly rate there. Those boxes are greyed here and say
  which machine they come from: change them on [Machines](../production/machines.md). A set-up or
  speed of 0 there keeps the one here, and a machine with no hourly rate changes nothing.
- Route steps on a quote whose rate row names no RL One machine are asked for when converting. The
  machine picked then goes on its rate here, so later quotes take that machine's figures too when it
  has an hourly rate.
- Box, partition and Custom quotes each have a rate of their own for the same die cutter. **Die cutter
  rates that differ** on the Boxes card lists those that don't match, and the costing says which
  rate it used. Name the same **RL One machine** on all of them, with its rate in Setup, to have one.
  A rate is wages before benefits unless **No benefits** is ticked.
- A Custom quote's step on a machine no row here names costs at the machine's own rate in Setup.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Related

- [Board price books](board-price-books.md)
- [Customer's copy of a quote](quote-customers-copy.md)
- [Submit a quote for approval, and approve one](approve-a-quote.md)
- [Recost items](recost-items.md)
