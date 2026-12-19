---
title: Connect QuickBooks
summary: Link RL One to the company's QuickBooks Online books, check the link works, and disconnect it.
screens: ["/setup/quickbooks"]
roles: [admin, manager, sales, estimating, production, purchasing, accounts, readonly]
---

# Connect QuickBooks

The link between RL One and RL Packaging's QuickBooks Online company. For now it only
connects and checks the link: invoices are still keyed into QuickBooks by hand, and sending
them over this link comes next.

## Where

Setup → Company and access → **QuickBooks**. Anyone who can view setup can see whether it's connected and press
**Check connection**. **Only an Admin can connect or disconnect it.**

## Steps

1. Click **Connect to QuickBooks**. RL One takes you to Intuit's page.
2. Sign in with a QuickBooks login that is an **admin** of the company, pick the company and
   approve RL One.
3. Intuit brings you back to Setup → QuickBooks: "QuickBooks is connected", with the
   company's name, country and home currency.
4. Click **Check connection** any time. RL One reads the company now and shows how many
   customers QuickBooks has and its sales tax codes, under **What QuickBooks holds**.

To stop, click **Disconnect** and confirm. Nothing in QuickBooks is changed or deleted, and
an admin can connect again at any time.

## Good to know

- **Not set up** means this site doesn't have RL One's Intuit app keys yet; whoever deploys
  RL One adds them. Nobody at RL Packaging needs to do anything on this screen until then.
- The line under the company name says which books it reaches: **Sandbox (Intuit's test
  company)** while RL One is being tested, **Live books** once it uses the real company.
- RL One renews the link by itself every day. Intuit drops a link that goes unused for 100
  days, so **Renew by** only gets close if the daily renewal keeps failing; the reason then
  shows in red. If it says to connect again, an admin clicks **Disconnect**, then
  **Connect to QuickBooks**.
- If you cancel on Intuit's page, or take too long (15 minutes), you come back with a message
  saying so. Click **Connect to QuickBooks** again.

## Coming from the old system

The old system's link to Sage (`PCKm008` Sage Customer Details, and the Update Invoices
routines) was never used at RL Packaging. Accounting keys invoices into QuickBooks Online
by hand today.

## Related

- [Issue and post invoices](issue-and-post-invoices.md)
- [Invoice export](invoice-export.md)
