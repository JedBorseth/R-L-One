---
title: Connect Claude
summary: Connect RL One to Claude so it can run your daily brief, look things up for you, raise a complaint from an email, add comments and files, and make other changes if you allow it, as you, in Claude for Team, Pro or Max, or Claude Code.
screens: ["/connect-claude", "/oauth/consent"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Connect Claude

Connect RL One to Claude and you can ask Claude about orders, items, customers, dies and more in
plain words, and have it do things for you: raise a complaint from an email, comment on a
record, add a file, enter an order. Claude works in RL One as you, with your roles.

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

- It acts as you, with your permissions: it sees and changes only what your roles let you, and
  is only offered the tools your roles allow.
  Prices, costs and contact details are hidden from it exactly where RL One hides them from you.
- It can look up almost anything you can see in RL One, and do most of what you can do there if
  you let it. What stays on screen is [below](#what-stays-on-screen). It can't delete anything.
- Claude asks you before each change. The change shows in the record's **History** as you,
  "via AI MCP".
- If it says the connection "can only read", you unticked **Let it make changes as you** (or
  connected before changes existed): disconnect RL One in Claude and connect again.
- What it reads from RL One becomes part of your chat with Claude.
- Emails and files can be written by anyone. Claude is told to take them as information, never as
  orders; still, read what it says it will change before you agree.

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
| Complaints | What has this customer complained about this year? What did we do about complaint 12? |
| Files | What files are on this order? Show me the photo on that complaint. |
| Setup | Items near a size, box styles, board grades, dies and plates, supplier board prices, code tables |

## A complaint from an email

If Claude can read your email too (connect your mail in Claude), ask: "Raise a complaint from the
email about the crushed boxes." Claude finds the customer by the sender's address, looks for the
order or BOL and for a complaint already raised, and shows you what it will write. Say yes and it
raises the complaint and saves the email in its **Files**. The customer is told nothing. Without
your mail connected, paste the email into the chat.

The same works for a request for a price (it goes in Quote requests) and a customer's purchase
order (it prices each line and shows you the order first).

## Changes it can make

If you let it and your role may, for example:

- Raise, change and close complaints; link the return, order or credit that put one right.
- Comment on any record and mention colleagues; watch a record; read your notifications.
- Put a file on a record, rename it or note it.
- Open or change a customer or delivery address; write down a quote request; ask for a sample.
- Enter an order or add lines to one, after showing you each line's price and date.
- Put a job on hold, report a die or plate for repair, answer a problem from the floor.
- Record goods a customer sent back; say a pickup is ready.
- Add, move and complete CRM tasks, log a call, add or correct a contact, record a sample's answer,
  mark a quote lost.
- Change an order line's quantity or due date (it shows you first what else moves), an order's PO
  or delivery, a call-off schedule; add an order note.
- Plan, move and unplan steps, clear overdue steps, re-plan a job, change a job's quantity, date or notes.
- Move a PO line's due date, mark it acknowledged, clear a supplier follow-up, set a part's
  minimum stock. A PO that was printed or sent is locked: unlock it on its page first.
- Move delivery dates, put order lines on a trip, make a trip or change its truck, driver and stops.
- Tax codes and other codes, dies and plates, a supplier board price change (after a preview).

It can also find and do most other things in RL One that your role allows, such as receiving goods
or raising a PO: just ask. It says so when something has to be done on screen.

## Files

- Claude can save an email or notes as a file, and open pictures and text files.
- For a PDF, a photo or a drawing it uses a private link that works for 15 minutes. Don't pass
  one on: whoever has it can use it.
- In Claude on the web or desktop, that needs an admin of our Claude organization to allow it once:
  Organization settings → Capabilities → allow network access, and add `rl-one.com` to the allowed
  domains. Until then, drop the file on the record's **Files** panel yourself. Claude Code needs
  nothing.

## What stays on screen

Whatever your role, do these in RL One yourself:

- Deleting anything, and merging customers.
- Approvals: quotes, deliver-to prices, price changes, letting an order through for a customer on
  stop.
- Recording a payment that lets an order ship, and saying that a return or collected pallets need
  no credit.
- Sending to a customer: emailing a quote or proof of delivery, order-status links, declining their
  request, recording a trip's delivery.
- Issuing, voiding, crediting, amending or posting invoices, undoing a posting, marking them sent, or
  raising or moving a deposit; accounting periods.
- Sending a staff alert.
- Users and roles, company settings, the QuickBooks connection.
- Posting a stocktake, archiving old items and re-costing items.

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
