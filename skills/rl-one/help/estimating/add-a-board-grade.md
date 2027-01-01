---
title: Add a board grade
summary: Add a board grade (one or the standard set for a flute) and the supplier prices that go with it.
screens: ["/setup/materials"]
roles: [manager, admin]
---

# Add a board grade

Add a grade when a supplier starts selling a board RL One doesn't know yet, so items can name it
and purchase orders can buy it.

## Where

Setup → Board and styles → **Board grades**. Needs `rates.edit` (Quoting, Manager, Admin).

## The standard grades for a flute

1. Click **Add standard grades**.
2. Pick the **Flute**.
3. Tick the grades to add (**Tick all** for every one) and click **Add grades**. Each is named
   as the old system's names grades (`ECT 32 C`) and carries its test.
4. Add what each supplier charges ([Board grades](board-grades.md#supplier-prices)).

## One grade

1. Click **New board grade**.
2. Pick the **Flute** first, then a **Standard grade** to fill in the grade from its test, or type
   the **Grade** yourself (`ECT 32 B`).
3. Fill in the test: **ECT (lb/in)** (edge crush, e.g. 32) or **Mullen burst (lb/in²)** (for #
   grades, e.g. 200).
4. Add a **Description**, the **Board type** and the **Weight (lbs per 1000 ft²)**.
   The weight is what trips and new BOLs estimate their weights from; without it they show none.
5. Fill in the **Linerboard combination** if you know it: each liner and medium with its weight
   and paper, the flutes, and any free text. Every board PO for the grade prints it
   ([Linerboard combination](linerboard-combination.md)).
6. Leave **Active** ticked and save.
7. Add the supplier prices for it.

## Good to know

- Inactive grades stay on old records but are no longer offered.
- A box that takes a number says so when what is typed isn't one. If a save is refused, here or on any
  form, the reason goes once you change something, and comes back if the next save is refused too.
- If someone else changes the grade while you have it open, a note shows their value beside yours for a
  box you both changed: keep what you typed or take theirs. Anything else they changed comes in by itself.
- Quoting doesn't use this list: a quote picks grade, liner and upgrades from the price books.
  If the quote's grade has no match here, convert asks you to pick a board, or to add it to this
  list from there. A quote can also add one board to both lists at once
  ([Use a board that isn't listed](use-a-board-that-isnt-listed.md)).
- The stock sheets on a quote match grades by reading the grade text (`ECT 32 C`, `200# B`,
  `ECT32 W`); a grade with other words in it (WRA, wax) counts as special board.

## Related

- [Board grades and supplier prices](board-grades.md)
- [Linerboard combination](linerboard-combination.md)
- [Flutes](flutes.md)
