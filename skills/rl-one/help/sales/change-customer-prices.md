---
title: Change a customer's prices
summary: Edit the price bands of a customer's price list for a part, with the reason kept in the price history.
screens: ["/prices", "/customers/$code"]
roles: [estimating, manager, admin]
---

# Change a customer's prices

Set what a customer pays for a part from now on: add or change price bands, or take the list out
of use.

## Where

Sales → Pricing → **Customer prices**, or the customer's record → **Prices** tab. Click the list's
row, or its **Edit prices** button. Needs `prices.edit` (Order desk, Quoting, Manager, Admin). Sales
/ CSR can see prices but not change them.

## Steps

1. Find the list (filter **Customer** on Customer prices) and click it.
2. Under **Price bands**, each row is a **From quantity** and a **Price each**:
   - change a quantity or price in place;
   - **Add band** for another break (up to 10);
   - the bin button beside a band removes it.
3. **Description** and **Currency** if they need changing.
4. **Live**: untick to stop orders taking their price from this list.
5. **Reason** (required): why the prices are changing, such as "Annual price review". It is kept
   in the price history against each band that changes.
6. Press **Save prices**. "Prices saved for …" confirms it.

## Good to know

- Each price applies from its quantity up to the next band's. Each band needs a different
  starting quantity.
- Prices are **per piece**. An order line priced per 1,000 takes the band's price × 1,000.
- New orders use the new prices; orders already entered keep theirs.
- A quoted break for exactly the ordered quantity still wins over the bands. See
  [How an order line is priced](how-a-line-is-priced.md).
- A list that says "on the first order; the item's quantity breaks go first" was started by the
  item's first order. It prices nothing while the item has quantity breaks. Saving it, changed or
  not, makes it the price agreed with the customer. While an approved increase waits, its new
  price and date are beside today's here too.
- Changing the price on an order line never changes the price list.
- Every change shows under **Recent price changes** with who, when and why.
- For many customers at once, use a price increase instead
  ([Run a customer price increase](run-a-customer-price-increase.md)).

## Coming from the old system

Replaces editing the customer price bands (`PCKt001dx`). The old system asked "Update Customer
Special Price?" when a line's price changed; RL One never updates the list from an order
([departures](../../../../docs/departures.md), "A line's price stays on the line").

## Related

- [Customer prices](customer-prices.md)
- [Set prices for a delivery address](deliver-to-prices.md)
