---
title: Sales and CRM
summary: Customers and prospects, CRM follow-ups, customer prices and increases, sales orders, and what customers ask for through their status links.
screens: []
roles: [sales, manager, admin, estimating, accounts, readonly]
---

# Sales and CRM

The **Sales** section of the sidebar is where RL Packaging keeps its customers, follows them up,
sets what they pay, and takes their orders. Quotes, items, items by size, recost and samples sit
in the same sidebar section but have their own guide: [Quoting and items](../estimating/README.md).

## Who uses it

- **Sales / CSR** (`sales` role): customers, contacts, CRM, orders, status links. Sees selling
  prices but can't change price lists.
- **Order desk**: everything Sales / CSR does, and changes customer prices.
- **Quoting**: customers, contacts and CRM; changes customer prices, runs price increases,
  approves deliver-to prices.
- **Accounts**: keeps customers' accounts, sets their credit status, credit limit and payment
  terms, sees prices and orders, and lets an account on stop through with a credit override.
- **Manager / Admin**: everything here.
- **Production, Purchasing, Read-only**: can look at customers and orders, without prices
  (Purchasing sees costs). **Shop floor** and **Warehouse / Shipping** can see orders but not
  customers.

## Pages

Screens:

- [Customers](customers.md): the list of accounts and prospects.
- [A customer's record](customer-record.md): one account, its figures and tabs.
- [CRM tasks](crm-tasks.md): follow-ups due, and your unapproved items.
- [Customer prices](customer-prices.md): every customer price list and recent price changes.
- [Price increases](price-increases.md): supplier and customer increases.
- [Sales orders](sales-orders.md): the order book.
- [A sales order](sales-order-record.md): one order, its lines, call-offs, shipments and invoices.
- [Order schedule](order-lines.md): lines across every order, filtered by dates and status.
- [Quote requests](quote-requests.md): what people asked us to price, who has it and by when.
- [Design requests](design-requests.md): drawings we ask the outside designer for.
- [Customer requests](customer-requests.md): quotes and repeat orders customers asked for.
- [Complaints](complaints.md): what a customer was unhappy with, and what was done about it.

Tasks:

- [Follow orders to delivery](follow-orders.md): star an order, and narrow lists to one rep.
- [Add a customer or prospect](add-a-customer.md)
- [Edit a customer's details](edit-a-customer.md)
- [Convert a prospect to a customer](convert-a-prospect.md)
- [Put an account on stop, or lift it](put-an-account-on-stop.md)
- [Orders paid for before they ship](orders-paid-before-shipping.md)
- [Add and edit contacts](customer-contacts.md)
- [Log a call, visit or email](log-customer-contact.md)
- [Manage delivery addresses](delivery-addresses.md)
- [Add, edit, complete or delete a CRM task](manage-a-crm-task.md)
- [Change a customer's prices](change-customer-prices.md)
- [Set prices for a delivery address](deliver-to-prices.md)
- [Run a customer price increase](run-a-customer-price-increase.md)
- [Record a supplier increase](record-a-supplier-increase.md)
- [Price increase letters](price-increase-letters.md)
- [Roll an order back to the old price](roll-back-a-price-increase.md)
- [Enter a sales order](enter-a-sales-order.md)
- [How an order line is priced](how-a-line-is-priced.md)
- [Add lines to an open order](add-lines-to-an-order.md)
- [Amend an order line](amend-an-order-line.md)
- [Cancel an order line](cancel-an-order-line.md)
- [Cancel an order](cancel-an-order.md)
- [Change an order's customer](change-an-orders-customer.md)
- [Hold an order or invoice for a price dispute](hold-for-a-price-dispute.md)
- [Change an order's PO, delivery or line details](change-order-details.md)
- [Charges on an order](order-charges.md)
- [Schedule call-offs](call-offs.md)
- [Send an order acknowledgement](order-acknowledgement.md)
- [Send a customer an order-status link](order-status-links.md)
- [Handle a customer request](handle-a-customer-request.md)

## Words

- **Account code**: a customer's short code, 1 to 10 letters or digits (`ZZACME`). It is how
  customers are named everywhere in RL One. It can be changed with **Change code** on the
  customer's record (`setup.edit`), or when a prospect is converted: see
  [Change the account code](edit-a-customer.md#change-the-account-code).
- **Customer / prospect**: the account's **Type**. A prospect is a company being quoted that has
  not ordered yet. It becomes a customer ("Convert to customer") when its first purchase order
  arrives.
- **Account opening**: the new customer form and credit application, recorded on a prospect
  before its first order.
- **Rep**: the salesperson who looks after the account (a code from the rep table).
- **Credit status**: Clear, Refer, Over limit, Pro forma, New / closed or On stop. **On
  stop** blocks orders and shipments for that account; **Pro forma** holds shipping until the order is
  paid for.
- **On stop**: credit control has stopped the account. A **credit override** lets one order or one
  shipment through.
- **Cash account**: flagged on the account and its orders. What it changes is still to be decided.
- **Item letters**: two to five letters that start the customer's item and quote numbers
  (`ZZA1000`).
- **Contact log**: calls, visits, emails and meetings with the account, with their outcome.
- **CRM task**: a follow-up for someone to do by a date (call back, chase a sample, chase a quote).
- **Price list** (customer price): the price bands a customer pays for one part. **Band**: a
  price each from a starting quantity up to the next band.
- **Deliver-to price**: a price list for one of the customer's delivery addresses, used before
  the default list.
- **Quoted break**: a quantity and price from the item's quote. An order for exactly that
  quantity takes that price.
- **Minimum order value**: the least a line may be worth at its quantity break.
- **Price increase**: a supplier increase raises a board price book; a customer increase raises
  customers' selling prices from an effective date. **Record only**: an increase the prices
  already include, kept so reorders show it.
- **Price typed**: an open order line at a price nothing on file gives.
- **Price hold**: an order or invoice held for a price dispute. Its invoice can't be issued until
  the hold is cleared.
- **Roll back**: put an order line back to its price before an increase, as an exception.
- **Customer PO**: the customer's purchase order number. RL One shows it first, with our order
  number small beside it ("PO 4521 300052").
- **Order line**: one item on an order, with its own quantity, due date and job (works order).
- **Call-off**: an instalment of an order line, with a date, quantity and the customer's
  reference. The job makes the whole quantity; each call-off ships and invoices on its own.
- **Acknowledgement**: the document confirming an order to the customer. RL One records when it
  was **sent**, not when it was printed.
- **Charges**: amounts billed beside the goods, such as plates, dies or freight. **Once** goes on
  the next invoice; **Every shipment** on each.
- **Status link**: a web page (`/s/…`) a customer opens without signing in to see their order
  progress and ETAs. No prices.
- **Customer request**: a quote or repeat order a customer asked for on their status link.
