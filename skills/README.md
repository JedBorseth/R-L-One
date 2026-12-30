# Claude skills

`rl-one/` is the **RL One skill** for Claude: what RL One is, how it writes things, and a user
guide to every screen and task, so staff can ask Claude how to use RL One. It works alongside
the RL One connector ([docs/mcp.md](../docs/mcp.md)), which gives Claude live data and some
changes it may make.
The skill holds no data and no secrets; it is uploaded to claude.ai by an Owner.

- `rl-one/SKILL.md`: when to use it and how to answer.
- `rl-one/help/index.md`: every help page with a one-line summary (generated: `pnpm skill index`).
- `rl-one/help/<area>/`: the pages. Each area has a `README.md` (what the area is for, its
  screens, its words) and one page per screen or task.

`pnpm skill zip` builds `dist/rl-one-skill.zip` for upload. `apps/web/test/skill.test.ts` fails
when a staff screen in the sidebar has no help page or the index is out of date: a pull request
that adds or changes a screen updates its page.

## Writing a help page

Write for a member of staff at RL Packaging who is new to RL One, maybe coming from
the old system. Say what to click and what happens, in the words the screen uses.

```markdown
---
title: Enter a sales order
summary: Take a customer's order for one or more items and raise the jobs to make them.
screens: ["/orders", "/orders/new", "/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Enter a sales order

One or two sentences: what this is for and when you'd do it.

## Where

Sales → Sales orders → **New order**. Needs `orders.edit` (Sales / CSR, Manager, Admin).

## Steps

1. Pick the customer (type the code or part of the name).
2. ...

## Good to know

- Rules the screen enforces, what happens next (a job is raised, stock is reserved), what
  other screens it changes, common mistakes and how to fix them.
- Who can see prices or costs on it.

## Coming from the old system

The old-system program(s) this replaces (`PCKm012`) and anything that works differently
([docs/departures.md](../../../../docs/departures.md)). Leave out if nothing to say.

## Related

- [Approve an item](../estimating/approve-an-item.md)
```

Rules:

- **Accurate to the code, not to the old system.** Check every screen name, menu path, button,
  field label, permission and rule against the route component (`apps/web/src/routes/_staff/`),
  the sidebar (`apps/web/src/components/app/nav.ts`), the contract (`packages/domain`) and
  `RPC_PERMISSIONS`. If the app doesn't do something yet, say so plainly or leave it out.
- **Front matter**: `title`, `summary` (one line, used in the index), `screens` (the route
  paths the page covers, as in nav.ts and the route tree, `$param` for parameters), `roles`
  (from `packages/domain/src/Permissions.ts`: admin, manager, sales, orderdesk, estimating,
  production, shopfloor, purchasing, warehouse, accounts, readonly, driver, designer).
- **Shop language.** Sizes in decimal inches (12.375"; RL One stores sixteenths). Board is width and
  length, never deckle/chop, never millimetres. Customers and suppliers by code.
- **No live business data.** Examples use made-up `ZZ` codes (customer `ZZACME`, item
  `ZZ1001`), no real customer names, prices or people.
- **Plain markdown.** Relative links between pages; no images; keep a page under ~150 lines.
  File names are lower-case-with-hyphens, named for the screen or the task.
