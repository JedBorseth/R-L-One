---
title: Connect Claude
summary: Connect RL One to Claude so it can run your daily brief, look things up for you, and make some changes if you allow it, as you, in Claude for Team, Pro or Max, or Claude Code.
screens: ["/connect-claude", "/oauth/consent"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Connect Claude

Connect RL One to Claude and you can ask Claude about orders, items, customers, dies and more in
plain words, and have it make some changes for you. Claude works in RL One as you, with your roles.

## Where

Overview → **Connect Claude**, on production RL One. It shows the **Connector URL** with a copy
button, and these steps. It isn't in the sidebar on staging (the copy with made-up data), and
opened there it only says to connect to production instead ("Only on production").

## Steps

**Claude for Team or Enterprise**

1. Once, an Owner of the Claude organization adds RL One: Organization settings → Connectors →
   Add → Custom → Web. Name it RL One, paste the connector URL, then Add. If Claude shows
   "Identity source · Claude" and asks for a trusted issuer URL to add in RL One, don't
   continue: click **Change** and pick RL One's own sign-in. RL One has no trusted-issuer
   setting, and that option would skip the Microsoft sign-in and RL One's access rules.
2. Then each person connects their own account: Settings → Connectors → RL One → **Connect**.
   Sign in with your Microsoft account if asked, check the page RL One shows you, then
   **Allow**.

**Claude Pro or Max (your own plan)**

1. Settings → Connectors → Add custom connector. Name it RL One, paste the URL, then Add.
2. Connect, sign in with your Microsoft account if asked, then **Allow**.

**Claude Code**

1. In a terminal, run the command the page shows (copy it with its button):
   `claude mcp add --transport http rl-one <connector URL>`.
2. In Claude Code, type `/mcp`, pick rl-one and choose Authenticate. Your browser opens RL One:
   sign in, then Allow.

## The "Connect to RL One?" page

When you connect, RL One shows **Connect to RL One?**: the app asking (by the name it gave
itself), the account you're **Signed in as**, and where it **Sends you back to**. "Only allow it
if you just asked Claude to connect to RL One." Click **Allow**, or **Deny**.

**Let it make changes as you** is ticked. Leave it ticked to let Claude make changes when you
ask it to; untick it to let Claude only read. To change your mind later, disconnect RL One in
Claude and connect again.

- "This request has expired: they last ten minutes." Go back to Claude and connect again.
- If you have no role yet, are disabled or are outside your hours, there's no Allow button: ask an
  admin, then connect again.

## What Claude can and can't do

- It acts as you, with your permissions: it sees and changes only what your roles let you.
  Prices, costs and contact details are hidden from it exactly where RL One hides them from you.
- It can look up almost anything you can see in RL One, and change some of it if you let it:
  both lists are below. It can't delete anything.
- Claude asks you before each change. The change shows in the record's **History** under your
  name, as if you had made it on screen.
- If it says the connection "can only read", you unticked **Let it make changes as you** (or
  connected before changes existed): disconnect RL One in Claude and connect again.
- What it reads from RL One becomes part of your chat with Claude.

## What to ask

**"What needs my attention today?"** or **"Run my brief."** One answer with: your CRM tasks that
are overdue, due today or done in the last 7 days; overdue jobs; jobs planned to finish after
they're due, and machines with more hours planned than they have; jobs running by the next working
day without their board; deliveries due in the next 7 days that are short of stock or not on a
trip; overdue purchase orders; and job sheets still to print by the next working day. You only get
the parts your role can see.

Or ask about one thing:

| About | For example |
| --- | --- |
| Customers | What follow-ups do I have? When did we last talk to ZZACME, and who do I call? |
| Quotes and samples | Which quotes are waiting for an answer? Which are waiting for approval, and why? Why do we lose quotes? |
| Any record | Who changed the due date on order 10234, and when? What did we say about this quote in the comments? |
| Orders and invoices | Which order lines are late? Which orders still need acknowledging? What's waiting to be invoiced? |
| Production | Where is job 10234? Which days are over capacity? What does a machine have to run? Why did machines stand last week? |
| Purchasing and stock | What's late from a supplier? Which jobs are short of board? What should we re-order? Where is this part? |
| Shipping | What's due out this week and not on a trip? What's on today's trucks? Which BOLs have no signed proof? |
| Setup | Items near a size, box styles, board grades, dies and plates, supplier board prices, code tables |

**Changes it can make**, if you let it and your role may:

- Add, move and complete CRM tasks, log a call, add or correct a contact, record a sample's answer,
  mark a quote lost.
- Change an order line's quantity or due date (it shows you first what else moves), an order's PO
  or delivery, a call-off schedule; add an order note.
- Plan, move and unplan steps, clear overdue steps, re-plan a job, change a job's quantity, date or notes.
- Move a PO line's due date, mark it acknowledged, clear a supplier follow-up, set a part's
  minimum stock. A PO that was printed or sent is locked: unlock it on its page first.
- Move delivery dates, put order lines on a trip, make a trip or change its truck, driver and stops.
- Tax codes and other codes, dies and plates, a supplier board price change (after a preview).

Do the rest in RL One: pricing, sending or approving quotes, entering or cancelling orders, raising or sending POs, receiving goods,
booking production or stock, shipping, issuing or crediting invoices, and anything about users.

## Disconnecting

- In Claude: Settings → Connectors → RL One → Disconnect.
- In Claude Code: `claude mcp remove rl-one`.

## Good to know

- Only @rlpackaging.ca staff can connect, through the normal Microsoft sign-in.
- If an admin disables you, Claude loses access too. Enabled again? Connect again.
- A connection lasts up to 90 days, counted from the RL One sign-in you connected with. When Claude
  says it needs to connect again, click **Connect** and **Allow**, as the first time.
- Ask Claude in shop language: account codes, item numbers, sizes in inches.

## Related

- [Roles and permissions](roles-and-permissions.md)
