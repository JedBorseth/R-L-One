---
title: Add a style
summary: Add a new box style, or copy one to another flute or number, and give it a standard route.
screens: ["/setup/styles", "/setup/styles/$styleId"]
roles: [manager, admin]
---

# Add a style

Add a style when RL Packaging starts making a new box design, or needs an existing one on another
flute.

## Where

Setup → Board and styles → **Styles**. Needs `setup.edit` (Manager, Admin).

## Copy an existing style (quickest)

1. Open the style to copy and click **Copy style**.
2. Give the **New style number** and **New flute**, and a **Description**.
3. Click **Copy style**. The new style has the same settings, components and standard route.

## Start from scratch

1. Click **New style**.
2. Fill in **Style number**, **Flute**, **Description**.
3. Pick the **Blank layout (FEFCO)** the box follows, and the **Dimensions** mode
   (usually **Calculated blank and scores**).
4. Add **Components** if the box is made of more than one piece (up to five; **Add component**).
5. Leave **Live** ticked and save.
6. On the style's page, click **Edit route** and add the steps every box of this style runs
   through. Then set each step's **Conditions** (e.g. a printing step only when printed, a
   die-cutter only when die cut).

## Good to know

- A style with no blank layout, or with manual dimensions, makes staff key the blank on every
  item.
- The flute's allowances (Setup › Quoting rates) decide how much the panels add to the inside
  size.
- Items record no case maker, so a step whose condition needs one is never copied to a new item.
  (The step dialog also says items record no hand holes; they do now, and **Only with hand
  holes** works.)

## Related

- [Styles](styles.md)
- [Create an item](create-an-item.md)
