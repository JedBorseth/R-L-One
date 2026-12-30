---
title: Retire a die or plate
summary: Take a broken or scrapped die or plate out of use, keep it on record, and free its number.
screens: ["/tooling/dies", "/tooling/plates"]
roles: [production, manager, admin]
---

# Retire a die or plate

Retire a die or plate when it is broken, scrapped or no longer kept. To see which have not been used
for a while, use **Not used in** on the list ([Find ones to scrap](dies-and-plates.md#find-ones-to-scrap)).

## Where

Production → Dies and plates → **Dies** or **Printing plates** → **Retire** on the row. Needs `production.edit`.

## Steps

1. Press **Retire**.
2. The dialog says how many items still name it.
3. **Reason**: e.g. "Rule broken, scrapped".
4. Press **Retire die** (or **Retire plate**).

## Good to know

- It stays on record but leaves the list. Tick **Include retired** to see it.
- Its number is freed, so a remade tool can take the same number.
- To bring it back, **Edit** it and pick a condition. Saving an **Edit** window that was open
  before it was retired is refused, so it is not brought back by accident.
- Items that name it still name it: change them if a new tool replaces it.

## Related

- [Dies and printing plates](dies-and-plates.md)
