---
title: Orders due
summary: What open orders still have to deliver, late and week by week, by customer, item or machine.
screens: ["/reports/orders-due"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Orders due

How much is due to ship and when: what's already late, this week, each of the next four weeks,
and later.

## Where

Reports → Order reports → **Orders due**. Needs `orders.view`. Value needs `prices.view`.

## Steps

1. **Analyse by**: **Customer**, **Item** or **Machine**.
2. **Measure**: **Quantity** or **Value**.
3. **Customer**: one account, or all.
4. Read the chart (due by week) and the summary table: a row per customer, item or machine,
   with columns for late, the rest of this week, each of the next four weeks, later, and Total.
5. Click a figure to list those deliveries under **Deliveries due**; **Show all** clears it.
6. **Print** if needed.

## Deliveries due

Order, Customer, Customer name, Customer PO, Item, Description, Job, Machine, Due qty and
Value (C$).

## Good to know

- Values are in Canadian dollars; a US dollar order counts at its own exchange rate.
- Late means due before today.
- A week runs Monday to Sunday.
- "Nothing is due on open orders." when the order book is clear.

## Coming from the old system

Replaces Orders Due Analysis (`SOPe016`), which was only a chart.

## Related

- [Outstanding orders](outstanding-orders.md)
- [Delivery schedule](delivery-schedule.md)
