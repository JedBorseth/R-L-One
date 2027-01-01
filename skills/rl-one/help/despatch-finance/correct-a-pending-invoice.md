---
title: Correct a pending invoice
summary: Change a To issue invoice's customer PO, notes, each line's price, tax code and PO, the quantity billed when some goods didn't arrive or came back, and the gaps between its lines, or add a forgotten charge, before it is issued.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Correct a pending invoice

Before an invoice is issued it can be corrected freely, with no record needed.

## Where

The invoice (page or side sheet) → **Edit**. Shown on an invoice or manual invoice that is
**To issue**. Needs `invoicing.edit` and `prices.view` (Order desk, Accounts, Manager, Admin).

## Steps

1. Open the invoice and click **Edit**.
2. Change the **Customer PO** and **Notes**, and on each line the **Income account**, **Price**,
   **Tax code** and **PO**. A charge's **Quantity** can change too:
   correct the number of **Pallets** here.
3. To add or remove extra space between lines on the printed invoice, tick or untick
   **Gap above** on a line (every line but the first has one).
4. To bill a charge that was forgotten (a die, a rush charge, freight), click **Add charge**. Pick
   a **charge item** or leave it **Typed**, then fill in the description, quantity, price (for one)
   and tax code.
5. Check Goods, Tax and Total at the bottom.
6. Click **Save invoice**. RL One says "Invoice … saved" with the new total.

## Bill only what arrived

When a delivery was short or refused, or goods came back, and the invoice is still **To issue**,
change the invoice rather than crediting it later:

1. Click **Edit**. If the delivery record counted what arrived, a note at the top says so: click
   **Bill what arrived** to fill in the quantities. For a load nobody took it is **Bill none of the
   goods**. When a [return](credit-a-return.md) not credited yet brought goods back, the note names
   it: click **Take off what came back**.
2. Or type the **Quantity** yourself:
   - on a line counted short, or any goods line when nobody counted: down to 0;
   - on a line some of which came back: down to what the customer kept;
   - on a line already billed for fewer: any number up to what shipped, to correct it.

   It never goes above what shipped. Other goods have no box: they bill what shipped.
3. **Why the quantity billed changed** starts with what the delivery record or the return says. It is
   needed, and is kept under **Amendments** with who and when.
4. Change the **Pallets** line too if those shouldn't be billed, then **Save invoice**.

Taking all of a return's goods off settles it: it leaves **To credit** and says "Taken off invoice …
before issue". Bill them again before the invoice is issued and the return goes back on the list. If you
cancel a return recorded by mistake, put the quantity back up here too.

Only the bill changes: the BOL, the order and stock stay as they were. To send the rest, ship it on
another BOL; the order line has to be open for that.

## The tax warning

A **Tax warning** at the top of a To issue invoice means its goods went to another province or
country than the customer is billed in, and lines are taxed at the customer's code instead of that
province's, or Setup has no code for it ([Tax by province](../general/tax-by-province.md)). It goes
away when no line is on the customer's code any more, or when the delivery address is given that
same code by name because it is right. See [Which tax code is
used](../sales/delivery-addresses.md#which-tax-code-is-used).

It also asks you to check a **PST** that the province's code added and the customer's own code leaves
off, such as goods for a US customer delivered in BC. RL One charges it because of where the goods go;
if the customer is PST exempt, change the lines here. **Why this tax**, under the totals, says for each
code whether it is the customer's, the delivery address's or the province's.

It also shows when the customer's own code looks wrong where it is billed: an Ontario customer on GST
5% where Setup has HST, a US customer on a Canadian tax, a code with no rate, or no code at all. RL One
never changes a tax code by itself: change the lines here, and the customer's code for next time
([a customer's tax code](../sales/edit-a-customer.md#good-to-know)).

## Good to know

- If somebody issues the invoice while you are editing it, the form stays open and says so. Copy what
  you typed, close it and press **Amend** ([amend an issued invoice](amend-an-issued-invoice.md)).
- A line added with **Add charge** has a **Take off line …** button (×) at its end until the invoice is issued.
  The lines the shipment raised can't be taken off: set the price to 0 to bill nothing for one.
- Adding a charge here doesn't touch the order: a one-off charge still on the order goes on its
  next shipment's invoice too, so take it off the order.
- Until it is issued, an invoice follows the customer's address, terms and tax number. Issuing
  keeps them as they are that day ([an invoice's page](invoice-page.md)).
- When a customer's PO comes in after shipping, saving it on the order can put it on the invoice
  too ([the customer's PO](../sales/change-order-details.md#the-customers-po)).
- An invoice [held for a price dispute](../sales/hold-for-a-price-dispute.md) can still be edited:
  correct the price, then clear the hold.
- The **Pallets** line bills the pallets on the BOL's lines (else the stock pallets they came from)
  at the order line's price per pallet. A pallet two lines share is billed once. A drop-ship BOL
  with no pallet count has no Pallets line.
- Goods quantities come from the BOL. Bill fewer as [above](#bill-only-what-arrived); if the BOL
  itself is wrong, [cancel it](cancel-a-bol.md) and ship again.
- The invoice date is set when it is issued.
- A new price works the line's goods and tax out again, and a new tax code its tax; a PO or
  gap alone leaves the values as they were.
- A new invoice with goods and charges (die charge, delivery and so on) already has a gap above
  its first charge, so the charges print apart from the goods. Untick it to close the gap.
- Gaps are layout only: they change no price or total, the accounting export or credit notes.
  Once the invoice is issued its gaps are fixed.
- A credit note can't be edited: void it and raise another.

## Related

- [Which correction?](which-correction.md)
