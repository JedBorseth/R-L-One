---
title: Design requests
summary: Ask the outside designer for a CAD or drawing, answer their questions, get the files back and accept them. It is the only page the designer has.
screens: ["/design-requests", "/design-requests/$requestNo"]
roles: [sales, estimating, production, manager, admin, purchasing, accounts, readonly, designer]
---

# Design requests

The drawings RL Packaging asks its outside designer for: what to draw, for whom, by when, with the
files and the conversation in one place. It takes the place of the Trello **CAD Drawings** board.

**The designer reads everything on a request**: what you type, every file and every comment. Leave
out prices, costs and what you pay for dies.

## Where

Sales → **Design requests**. Needs `designs.view` (the office roles: not Shop floor, Warehouse /
Shipping or Driver). Sending, changing and accepting need `designs.edit`: Sales / CSR, Order desk,
Quoting, Production / Planning, Manager, Admin.

## Send one

1. Click **New request**.
2. **What to draw**: a line, such as "Tray for 12 jars".
3. **Pictures and files**: click **Add pictures or files**, drop them on the form, or copy a picture
   and paste it with Ctrl+V. On a phone or tablet, **Take photo** opens the camera. Click the × on
   one to leave it out.
4. Pick the **Customer or prospect**, or type the **Company** as it goes on the drawing. The designer
   sees the name, for the title block, and nothing else about the account.
5. **Item number**, when the item is on file.
6. **Style**, **Inside size**, **Board**, **Closure**, **Finished sheet size**, **Print** and
   **Details**. All optional: fill in what you know.
7. **Drawing due by** starts a week from today. Tick **Rush** to put it at the top of the list.
   Tick **We will cut a sample from it** if you will.
8. **CAD number**: leave it blank for the designer to give it a new one.
9. Click **Send request**. The designer is told. Its page opens, with the pictures under the
   details. Click one to see it full size.

To add more pictures or files later, open the request's **Documents** tab.

To change one later, click **Edit**. The designer is told what changed.

## Where it stands

| Status | Means | Who moves it there |
| --- | --- | --- |
| New | Sent, not started. | |
| In progress | The designer is drawing it. | The designer (**Start**), or us (**Send back**, **Answer**, **Open again**) |
| On hold | It waits for an answer. | The designer (**Ask a question**), or us (**Put on hold**) |
| To check | The drawing is in. | The designer (**Send for checking**) |
| Done | We accepted it. | Us (**Mark done**) |
| Cancelled | No longer wanted. | Us (**Cancel request**) |

The list shows the **Open** ones: rush first, then the soonest due. A late one says so. Filter by
**Status**, or search for words in it, the company, the item or the CAD number.

What you type with a move is kept as a comment on the request.

## Check a drawing

1. Open the request and its **Documents** tab.
2. Not right? Click **Send back** and say what to change.
3. Right? Click **Mark done**, and fill in the **CAD number** if it is still blank.
4. When the request names an item, **Copy files to item** on the **Documents** tab puts the files on
   the item. It shows to whoever may change items.

Ordering the die or plates, and cutting the sample, are not steps here: they are on
[Tooling to order](../purchasing-stock/tooling-to-order.md) and
[Samples](../estimating/samples.md).

## Who is told, and when

- **A new request, or a change to one**: the designer.
- **It moves, or somebody comments**: whoever sent it, the designer, and anyone who commented on it
  or watches it.

Nobody is told of what they did themselves. Everyone with the Outside designer role sees every
request.

## If you are the designer

Design requests is the page you land on, and the only one you have.

1. Open a request and click **Start**.
2. Need to know something? **Ask a question**. It goes on hold until R&L Packaging answers.
3. **Upload files** on the request: the CAD file (.ard, .acd, .a3d, .dxf and others) and a PDF of it.
4. Click **Send for checking**, with the **CAD number**.

The bell at the top right tells you about new requests, changes and answers. Turn on **Notify me on
this browser** there to hear when RL One is closed.

## Good to know

- A request that is done or cancelled can't be changed until you **Open again**.
- The designer can add files, not rename or delete them. You can do both.
- Nobody outside the company sees a request until an admin gives them the **Outside designer** role
  ([Give someone a role](../general/give-someone-a-role.md#someone-outside-the-company)).

## Coming from the old system

The old system has no record of what was asked for: this was kept on Trello.

## Related

- [Files on records](../general/files-on-records.md)
- [Quote requests](quote-requests.md)
- [Dies and printing plates](../production/dies-and-plates.md)
