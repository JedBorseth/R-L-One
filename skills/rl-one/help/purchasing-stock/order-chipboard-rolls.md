---
title: Order chipboard rolls
summary: Raise a PO for chipboard rolls for stock, bought by weight and priced per ton.
screens: ["/purchasing"]
roles: [purchasing, manager, admin]
---

# Order chipboard rolls

Chipboard rolls are bought by the ton for general stock and used for any job. They are stocked
in pounds and shown as tons, pounds, MSF and linear feet.

## Where

Purchasing → Purchase orders → **New roll PO**. Needs `purchasing.edit`.

## Steps

1. Click **New roll PO**.
2. Choose the **Supplier** and the **Due** date.
3. On each line, choose the roll, type how much in **tons**, **MSF** or **lin ft**, and the
   price per ton. RL One converts it to pounds at the roll's basis weight.
4. **Add a roll** for more lines.
5. Click **Raise roll PO**.

## From a quote or item

A won chipboard partition, sheeter quote or pad on roll stock shows **Rolls to order** on its quote or item: each roll
width (the one that trims least), the MSF and linear feet the job takes, in pounds and tons.
Choose the **Roll supplier**, **Price per ton** and **Due**, and click **Raise roll PO**. The
price starts as the quote's price a ton, in the supplier's currency: for a US$ supplier the
quote's Canadian price is converted at today's exchange rate.

## Good to know

- A roll is a stock part with a roll width and a basis weight (lb per MSF); add one on Inventory →
  **New part** → Roll.
- At goods in, each roll is weighed and becomes its own pallet. Rolls may come in over the
  shipping tolerance once you confirm; see [Receive goods](receive-goods.md).

## Coming from the old system

New in RL One: the old system bought board only as sheets.

## Related

- [Roll stock to order](roll-stock-to-order.md): a full truck of rolls for stock, proposed for you
- [Roll stock](roll-stock.md) and [Roll grades](roll-grades.md)
- [Add or edit a stock part](add-or-edit-a-stock-part.md)
- [Quoting area](../estimating/README.md): partition quotes
