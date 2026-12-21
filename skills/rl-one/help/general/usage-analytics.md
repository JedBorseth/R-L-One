---
title: What RL One records about how it's used
summary: The live RL One records which screens staff open, what they click and save, and replays of sessions with every word hidden, to find what to improve.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# What RL One records about how it's used

The live RL One sends usage analytics to PostHog, an analytics service, so whoever looks
after RL One can see which screens get used, where people get stuck and what goes wrong.
It records how RL One is used, not the business data in it.

## What is recorded

- **Screens opened**: which screen (for example "an order", not which order), when, and how you
  got there: the sidebar, search, a link, a button, or going back.
- **Searches that find nothing**: that a search came up empty, not what was typed.
- **Clicks**: which kind of button or link was clicked, without its text.
- **Saves**: each change saved (a new customer, an order updated, an invoice posted), and
  whether it was made on a screen or by Claude through the RL One connector.
- **Session replays**: a recording of the screen as someone uses it, with **every word and
  every typed value blanked out** and pictures left out. They show where people click and
  scroll, not what they read or type.
- **Errors** the browser hits, so they can be fixed.

Each person is known by their RL One user id and roles, not by name or email. Searches typed
into lists are dropped from the addresses that are recorded.

## What isn't recorded

- Customer names, prices, costs, quantities or anything else shown on a screen or typed in.
- Staging (the copy of RL One for trying things out), and the order-status pages customers open.

## Good to know

- Nothing changes on screen and there is nothing to switch on or off.
- Who may see what in RL One is unchanged; see
  [Who sees prices, costs and contact details](prices-costs-and-contact-details.md).

## Related

- [Record history](record-history.md): who changed a record, field by field
- [Connect Claude](connect-claude.md)
