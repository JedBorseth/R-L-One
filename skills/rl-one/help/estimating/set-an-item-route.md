---
title: Set an item's route
summary: List the machine steps an item's jobs run through, with set-up, speed and crew, and steps a supplier does.
screens: ["/specs/$specNo"]
roles: [estimating, sales, production, manager, admin]
---

# Set an item's route

The route is how the job runs through the factory: each step's machine and operation, in order.
Every job raised for the item copies it, and Planning schedules from it. An item without a route
gives jobs with no steps, which Planning never sees.

## Where

On the item page, the **Route** panel ("How the job runs through the factory") → **Edit**
(**Set route** when it has none). With `production.edit` (Production / Planning, Order desk,
Manager, Admin) at any status except archived. With only `estimating.edit`, on the latest version
while pending or unapproved.

## Steps

1. Click **Edit** on Route.
2. For each step set:
   - **Seq**: the order; steps run in sequence order.
   - **Machine**: pick the machine.
   - **Operation**: **Machine's standard**, None, or an operation code.
   - **Done by**: **Us**, or **Supplier: …** (an outside process, outwork). A step a supplier does keeps
     the machine it would run on in-house.
   - Set-up minutes, run speed and **Operators**: leave blank to use the machine's standard.
     Set-up and operators are whole numbers; the run speed is above 0.
3. **Add step** for more; use the arrows to move a step up or down, the bin to remove it.
4. Click **Save route**.

## Good to know

- A new item with a style starts with the style's standard route: the steps whose conditions
  its design meets (join, print, die cut, stock board, component). See [Styles](styles.md).
- A quote converted to an item brings the route from the quote. A step no machine was picked for is
  left off, and the item page offers to [add it](item-page.md#steps-not-on-the-route).
- The route also decides what [Cost it](cost-an-item.md) charges for labour, through the quoting
  rates' machine rows.
- A laminated item's route marks which steps make the inner sleeve
  ([Add an inner sleeve](add-an-inner-sleeve.md)). A step keeps its mark when you move it.
- Changing the route of an item that has been ordered is kept on its **History**, with the machines
  before and after. Jobs already raised keep their own steps. The costing isn't worked out again:
  **Recost** it if the machines changed ([Change an approved item](change-an-approved-item.md#costing-and-route)).
- Without `production.edit`, an approved item's route opens only while it has no steps (an item
  from the old system) or after a change to its design left it out of date.
- Planning can also set it from a job: [Give a job with no steps its
  route](../production/change-a-job-route.md#give-a-job-with-no-steps-its-route).

## Related

- [Item page](item-page.md)
- [Production](../production/README.md)
