---
title: Connect Claude
summary: Connect RL One to Claude so it can look things up for you, and make some setup changes if you allow it, as you, in Claude for Team, Pro or Max, or Claude Code.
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
- It can look up customers, items (including items near a size), box styles, flutes, board
  grades, suppliers and their board prices, code tables, and dies and plates.
- If you let it make changes, it can add and change tax codes, retire or restore any code, add,
  change and retire dies and plates, and apply a supplier board price change (after showing you
  a preview). More comes later. It can't delete anything.
- Claude asks you before each change. The change shows in the record's **History** under your
  name, as if you had made it on screen.
- If it says the connection "can only read", you unticked **Let it make changes as you** (or
  connected before changes existed): disconnect RL One in Claude and connect again.
- What it reads from RL One becomes part of your chat with Claude.

## Disconnecting

- In Claude: Settings → Connectors → RL One → Disconnect.
- In Claude Code: `claude mcp remove rl-one`.

## Good to know

- Only @rlpackaging.ca staff can connect, through the normal Microsoft sign-in.
- If an admin disables you, Claude loses access too.
- Ask Claude in shop language: account codes, item numbers, sizes in inches.

## Related

- [Roles and permissions](roles-and-permissions.md)
