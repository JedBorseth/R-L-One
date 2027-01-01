---
title: Change delivery or freight on a BOL
summary: Change how a BOL goes (method, window, freight terms, carrier) or its freight line after it is made.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin]
---

# Change delivery or freight on a BOL

Plans change after the BOL is made: the carrier is swapped, the customer collects instead, or
the freight was wrong.

## Where

A BOL's page → **Change delivery** or **Change freight**. Needs `despatch.edit`; freight also
needs `prices.view`.

## Change delivery

1. Click **Change delivery**.
2. Set the delivery method (Our truck, Carrier, Customer pickup), the window, the freight terms
   (Prepaid, Collect, Third party), call ahead and **Carrier** (the freight company). For a
   carrier, also the **PRO number**, **Freight class**, **Declared value ($)** and **Bill freight
   to**, which print on the BOL. A note says so when no carrier is named, or when the freight is
   Third party and nobody is named to bill: the BOL would print without them.
3. **Save**. RL One says "Delivery saved". Reprint the BOL if it already went out.

Only this BOL changes; the customer's usual terms stay as they are. A carrier, freight class or
**Bill freight to** you type every time can be kept on the [customer](../sales/edit-a-customer.md) or
on the [delivery address](../sales/delivery-addresses.md): new BOLs then start with it. A BOL on a planned trip
that is moved to a carrier or pickup comes off the trip.

## Change freight

**Change freight** is there only while the BOL's invoice is still **To issue**.

1. Click **Change freight**.
2. Type another description or amount and click **Save freight**, or click **Work out again**
   to use the current freight settings, or **Remove freight** to leave it off the invoice.

On a **Collect** or **Third party** load the customer or a third party pays the carrier, so freight on
our invoice would charge for it twice. It warns, and saves only once you say why it is billed all the
same. So does **Change delivery**, when it changes a load that bills freight to those terms. The reason
shows on the BOL's page.

After the invoice is issued, correct freight with a [credit note](raise-a-credit-note.md) or a
[manual invoice](raise-a-manual-invoice.md).

## Good to know

- If someone else changes the BOL while you have a form open, their change comes into it and what
  you typed stays. Where you both changed the same thing, choose **Keep what I typed** or **Use
  theirs**.
- Freight is added automatically only for accounts with **Apply delivery charge**, and only
  once a freight method is chosen in [Freight setup](freight-setup.md). Until then nothing is
  added, but the shipper can type a freight line in the Create BOL dialog.
- A Collect or Third party load never gets automatic freight.
- An order that already has a charge starting "Freight" gets no automatic freight, so it isn't billed
  twice.
- The freight line goes on the invoice as a charge, taxed like the rest.

## Related

- [A BOL's page](bol-page.md)
- [Freight setup](freight-setup.md)
