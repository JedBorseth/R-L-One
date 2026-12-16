---
title: Quoting rates and settings
summary: The settings every quote shares (wages, exchange, overs, validity, minimum order, follow-up, approval) and each quote type's rate table (machines, margins, flute allowances).
screens: ["/setup/quoting-rates"]
roles: [manager, admin, estimating]
---

# Quoting rates and settings

What the quote engine prices with: first the settings every quote type shares, then a rate table
per quote type. Item costing and recosts use the same rates.

## Where

Setup → **Quoting rates**. Needs `setup.view` to open and `costs.view` to see anything
("Quoting rates are costs" otherwise). Changing settings or rates needs `setup.edit` (Manager,
Admin).

## Quoting settings

Shared by every quote type; new prices use them as soon as you click **Save settings**.

| Group | Fields |
| --- | --- |
| Benefits on wages | Added to every wage rate to give the burdened labour cost per hour. |
| Currency and costing | **FX US$ → CA$** (CA$ per US$ when buying from a US$ price book), **US$ selling divisor** (CA$ price ÷ this = the US$ price on a quote), **Overhead** (on labour, custom quotes), **Overs** (extra sheets; RL uses 0), **Near break** (offer a quantity within this % of a cheaper board tier). |
| Customer's quote | **Valid for**, **Lead time**, **Over or under** (how far quantities may run over or under an order, printed on acknowledgements), **Minimum order value** (each quantity break is billed at least this; 0 = none), **Terms printed on the quote**. |
| Follow-up | **Follow up after** (working days, Mon–Fri, after a quote is sent; 0 raises no task) and the **Task type** of the CRM task. |
| Approval | **Approval required** (Every quote / Off), **Auto-approve under**, **Minimum margin** (approvers are warned below it), and the **Approvers** (add each by email). With nobody named, nothing needs approval. |

## Rate tables

One card per rate table: the box types share one (Slotted boxes, Pads, Trays, 5-panel wraps,
Specialty boxes, Die cut), and Partitions, Sheeter & laminating, Laminated, Kitted and Custom
have their own. A card marked **Placeholder defaults** still has the made-up starting numbers:
replace them. Each card has **Save**, **Discard changes** and **Reset to defaults**.

The box table holds:

- **Machines**: a row per machine with its speed (DW pcs / hr), its rates (Total $/h, Set-up $), and the
  **RL One machine** it is. Naming the machine is what lets a won quote's route, and an item's
  costing, land on real machines.
- **Small runs, waste and freight**: handling, waste, and the pallet and truck sizes used to work
  out quantity per pallet and per truck.
- **Margin, printing, extras and pads**: including **Starting gross profit**, the margin new box
  quotes and item costing start from.
- **Die cut**: gap between blanks (0 = common-line), sheet edge, the stripping machine.
- **Flute allowances**: per flute, the inches added to each inside Length, Width and Depth per
  panel, and the caliper.

## Good to know

- Saved quotes keep their prices until recalculated; items keep theirs until
  [recosted](recost-items.md).
- Machine rates on Setup › Machines are for planning and stock valuation; quotes and items cost
  from the machine rows here.
- Route steps on a quote whose rate row names no RL One machine are listed when converting.

## Related

- [Board price books](board-price-books.md)
- [Submit a quote for approval, and approve one](approve-a-quote.md)
- [Recost items](recost-items.md)
