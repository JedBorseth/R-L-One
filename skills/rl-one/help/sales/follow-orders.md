---
title: Follow orders to delivery
summary: Star the orders you care about, see each one go from the customer's PO to delivery on your dashboard, hear when it is made and shipped, and narrow the order, production and shipping lists to one rep's customers.
screens: []
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
words: [where is my order, order status, track an order]
---

# Follow orders to delivery

Star an order once and RL One follows it for you: it stands out in every list, your dashboard
shows how far it has got, and the bell tells you when it is made, shipped and delivered.

## Star an order

1. Find the order in **Sales orders**, **Order schedule**, **Production**, **Shipping** (Ready to
   ship), **Delivery requirements** or the **Delivery schedule** (and **by day**).
2. Click the **star** at the start of its row. It fills in and the row is highlighted. Click it
   again to stop.

- The star is on the **order**, whichever list you click it in, so one star marks its lines, its
  jobs and its deliveries too. A job made for stock has no order, so its star is on the job.
- It is the same as **Watch** on the order's page: star one and the other shows it
  ([Comments and notifications](../general/comments-and-notifications.md)).
- A job's page says **Watching order** when you follow its order. Clicking that stops the order.
- Stars are yours alone. Nobody else's lists change.

## See where each one is

**Orders I'm following** is on the Sales dashboard, near the top. Other roles can add it with
**Customize** ([Your dashboard](../general/dashboard.md)). It has a row for each line of the orders
you starred, the most urgent first: customer, item, customer PO, quantity, due date (late ones in
red) and six steps, with the one it is on in words.

| Step | The words | Means |
| --- | --- | --- |
| 1. PO received | | The customer's PO number is on the order. Amber, and "No PO yet", while it isn't |
| 2. Materials | Waiting for materials | Its board, or goods bought in, aren't here |
| 3. Production | Waiting for production, In production | The board is here; then its job has started |
| 4. Ready to ship | Ready to ship | It is in stock |
| 5. Shipped | Part shipped: 400 of 1,000, Shipped | Some, then all, has left on a BOL |
| 6. Delivered | Delivered, Delivered short, Delivered damaged | The driver recorded it, or its signed proof of delivery is in |

- A delivery the customer turned away says **Refused at the door** and stays at Shipped.
- The steps use the rules of [Orders by stage](../general/dashboard-panels.md#orders-by-stage). That
  panel counts an order once, at its furthest-behind line; this one shows every line.
- A delivered line stays for **7 days**, then leaves. If nobody recorded the delivery, it leaves 7
  days after it shipped.
- Click a row to open the order. Click its star to stop following it; **Undo** puts it back.
- A line also shows if you watch its **job** or its **item**. Its star then stops that one.
- It shows the 10 most urgent. **View all** opens Sales orders with the same choice.
- If you are linked to a rep, **Starred** / **My customers** at the top switches to every open
  line of your own customers.

## Show one rep's customers

**Rep** and **Starred only** are above Order schedule, Production, the Production plan, Shipping (Ready
to ship), Delivery requirements and the Delivery schedule. Sales orders has **Starred only**
beside its own picker, which opens on **My orders** for a rep ([Sales orders](sales-orders.md)).

- **Rep**: **Everyone** (the default), **My customers** if you are linked to a rep, or any rep.
  An order's rep is its customer's.
- **Starred only**: just the rows with your star.

They work with the other filters, stay in the page's address (so Back, a bookmark or a shared link
keeps them) and narrow what **Export CSV**, **Download CSV** and **Print** give you. The figures
across the top of a page stay for everyone. A link with **My customers** shows whoever opens it
their own.

## Be linked to a rep

An admin sets this on Setup → Company and access → **Users and roles** → **Preferences** → **Sales rep**
([User preferences](../general/user-preferences.md)). Nobody is linked until then.

Once you are, **Notification settings** also offers **Watch records automatically when I… Get a new
sales order from one of my customers**. It is off until you turn it on, and covers orders entered
from then on.

## Good to know

- The star needs no more rights than seeing the list, and shows nothing extra: no prices, and no
  contact details for the shop floor.
- A kit's component jobs star the kit's order.
- In the Delivery schedule, a row tinted for its post code keeps that colour; its filled star shows
  it is starred.

## Coming from the old system

The old system had nothing like it: following an order meant looking it up in Order Status, Job
Status and the despatch lists in turn.

## Related

- [Sales orders](sales-orders.md)
- [Dashboard panels](../general/dashboard-panels.md)
- [Comments and notifications](../general/comments-and-notifications.md)
