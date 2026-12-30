---
title: Credit a customer return
summary: Raise a credit note from a return at the invoiced price, or link one already raised by hand.
screens: ["/returns/$returnNo", "/returns"]
roles: [accounts, manager, admin]
---

# Credit a customer return

A return takes the goods back; the money is put right with a credit note.

## Where

Customer returns → the return → **Credit the return**. Needs `invoices.credit` (Accounts,
Manager, Admin).

## Steps

1. On Customer returns, filter **Credit note: To credit** (or click **Returns to credit** on the
   dashboard) and open the return.
2. Click **Credit the return**.
3. Choose:
   - **Raise a credit note from the return**: credits what came back at the invoiced price,
     against the BOL's invoice. Edit **Reason on the credit note** if you like.
   - **Link an existing credit note**: type the **Credit note number** of one raised by hand.
4. Click **Raise credit note** or **Link credit note**.

The new credit note waits as **To issue**, like any other. The return now shows it under
Credit note.

## No credit needed

When the customer isn't due a credit (the invoice was corrected before it went out, say), click **No
credit needed…** on the return and say why. It leaves the list, and the invoice stops warning.
**Needs a credit after all** puts it back.

## Goods that ship again

When the return was recorded with **Ship them again**, the next BOL bills the goods a second time.
Credit the return, so the customer pays once. Until then the new invoice warns "It bills goods a second
time" with the return's number.

## Good to know

- Raising one needs the BOL's invoice to be issued. If the BOL has no invoice, link a credit
  note raised by hand.
- A credit note that ticked "Goods are coming back" can't be linked to a return, so goods are
  never restocked twice.

## Related

- [Raise a credit note](raise-a-credit-note.md)
- [Issue and post invoices](issue-and-post-invoices.md)
