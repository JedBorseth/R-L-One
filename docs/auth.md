# Sign-in and access

Staff sign in with their Microsoft 365 account. Only `@rlpackaging.ca` accounts get in, and
the few [people outside the company](#people-outside-the-company) an admin has added.
[Better Auth](https://www.better-auth.com) runs inside the website worker and keeps users and
sessions in our own Postgres (`auth_*` tables).

## How a request is checked

1. **Pages.** Every staff page sits under the pathless `_staff` layout
   (`apps/web/src/routes/_staff.tsx`). Its `beforeLoad` verifies the session on the server
   during SSR and sends anyone signed out to `/sign-in?redirect=…`. Once hydrated in the
   browser, subsequent client-side navigations reuse that cached user synchronously
   (`apps/web/src/lib/session-cache.ts`) so clicking links transitions immediately to the
   destination page and its skeleton loaders; if a session expires or is revoked, the next
   staff RPC fails with `Unauthorized` and `apps/web/src/rpc-client.ts` clears the cache. When
   the call was a save, or something is typed on the page (`lib/unsaved-work.ts`), **You were
   signed out** opens over the page (`components/app/sign-in-again.tsx`): signing in there, in a
   window of its own that ends on `/signed-in`, sends the refused call again, once. Only the same
   person carries on. Otherwise the browser goes to `/sign-in`.
2. **RPCs.** The website's `/rpc` proxy reads the session cookie and passes the user to the
   private backend in the `x-rl-one-user` header. It always drops the browser's own copy of
   that header first. The backend has no public URL, so only the proxy can set it, and it
   reads the header from the HTTP request only, never from a call in the request's body
   (`apps/server/src/RpcWire.ts`). A write that a page on another site sends is refused
   (`fromAnotherSite` in `apps/web/src/server/backend.ts`). A
   request with no session cookie is passed on without building Better Auth at all, and
   with one, the signed cookie cache answers without a database read for 5 minutes at a
   time. Each Worker isolate keeps one Better Auth, built once, and each request gets its own
   small pool, closed once the response is sent (`apps/web/src/server/auth.ts`). Better
   Auth's rate limiting is off: it would count per isolate. Better Auth's own check of the
   database schema is off, because it would run on every request;
   `apps/web/test/auth-schema.test.ts` checks the schema in CI instead.
3. **Backend.** Staff `RpcGroup`s apply `.middleware(Authentication)`
   (`packages/domain/src/Auth.ts`). The middleware (`apps/server/src/Authentication.ts`)
   decodes the header into `CurrentUser`, or fails the call with `Unauthorized`. A call that
   fails unexpectedly (a defect) answers `Something went wrong on the server.` and nothing
   more; the details go to the Worker's logs.

## Claude connector

Staff can connect RL One to Claude ([mcp.md](mcp.md)). Better Auth is then also an OAuth
server: Claude sends the person through the same Microsoft sign-in, they approve the app, and
Claude gets a token for `/mcp` only. Each `/mcp` request resolves that token to the user and
looks up their roles as `/rpc` does, then calls the backend as them. A tool that changes
something also needs the write scope the person may untick when they connect.

Claude can also be given a private address for one file, `/files/link/<token>`
([mcp.md](mcp.md#files)): it works without a session, for 15 minutes, for that file only. The
token is signed, and the person's roles are looked up when it is used.

## Operators on the shop floor

Operators sign in to a machine's tablet (`/floor`) with their own Microsoft 365 account
(go-live questionnaire X3). `operator_accounts` links an account's email to one operator code,
one to one, so their timers are booked to them without asking. An operator can link their own
account once, on the tablet; changing or removing a link is done on Setup > Code tables >
Operators. An account with no link still works: it picks the operator on the tablet.

## Drivers

Drivers sign in to driver mode (`/driver`) on their own phone with their own Microsoft 365
account, and hold only the Driver role. The email on the driver's record (Setup > Transport)
says which driver they are; an account with the role but no driver sees no trips. Their home
page is driver mode, and they can call only the driver-mode RPCs, which return their own
trips: `getDriverDay` refuses another driver's code to anyone without `despatch.edit`
([transport.md](transport.md), "Driver mode").

## Customer pages

Customers never sign in. The pages meant for them go under `/s/` outside the `_staff`
layout, call an RPC group without the middleware, and look records up by an unguessable,
revocable token. The one such page is the **order-status link** (go-live questionnaire
X4): `/s/<token>` (`apps/web/src/routes/s/$token.tsx`), read through `OrderStatusRpcs`
(`packages/domain/src/StatusLink.ts`, `apps/server/src/status-links/`).

- **Who makes them.** Staff create a link from a sales order (one order) or from a customer
  (every open order of that customer), copy it and send it themselves; RL One does not email
  these links ([email.md](email.md) lists what it does email, always from orders@rlpackaging.ca).
  Staff see who created each link, when it expires, when it was last opened and how often,
  and who revoked it. Making, listing, replacing and revoking links are staff RPCs (`StatusLinkRpcs`,
  behind the middleware).
- **The token.** 32 bytes from the Web Crypto random generator, written as 43 base64url
  characters: 256 bits, so guessing or enumerating links is pointless and needs no rate
  limit. The database keeps only its SHA-256 (`status_links.token_hash`) and its first six
  characters, to tell links apart. The full link is shown once, when it is made; a lost link
  is replaced (`replaceStatusLink`): one transaction revokes the old link and makes a new one
  with the same scope, last day and requests setting, whose token is shown once in turn.
- **When it stops working.** When revoked (for good), or after its last day if it has one
  (on the business calendar). A link to an order cancelled later still opens and says the
  order was cancelled; a cancelled order can't get a new link.
- **One answer for every failure.** A malformed, unknown, revoked or expired token gets the
  same `StatusLinkInvalid` and the same neutral "This link is no longer valid" page, so the
  page never says whether a link ever existed.
- **What it shows.** Order number, the customer's PO, order date, and for each line not
  cancelled: description, the customer's own part number, quantity ordered and shipped, progress
  (on order for goods we buy in; for those we make order received, waiting for materials,
  scheduled, and in production only once work has started; then ready to ship, part shipped,
  shipped), each shipment's BOL number, date and quantity, its call-offs (each with its
  quantity, the customer's reference, progress and ETA), and an ETA. The **ETA** is the day the
  next delivery is due: the line's due date, or its next call-off's. While the goods are still to
  be made it is later if the plan says so: the day the job's last in-house operation finishes,
  plus the planning buffer, counted in the plant's normal working days (closed days and catch-up
  Mondays don't count), or the day a supplier's work on it is due back if that is later. Once the job is complete or stock covers the delivery, the plan no longer
  matters. A day that has passed reads "to be confirmed" ("soon" when the goods are ready). Never
  prices, costs, notes, account details, staff
  names or another customer's orders: every order is selected by the link's customer as well
  as its order.
- **Proof of delivery.** Once our driver has confirmed a delivery, its shipment says the day and who
  signed for it, and links to the signed proof (`/s/<token>/proof/<BOL>`, `getOrderStatusProof`):
  the customer's copy, the same picture that is emailed ([transport.md](transport.md)), with no
  photo, location or driver's note. A refused delivery shows neither. A signed BOL that
  staff uploaded can carry anything written on it, so it is offered only while **The customer can
  open it from their order-status page** is ticked on the BOL (`despatch_proofs.customer_may_see`):
  ticked to start on a new upload, except for goods a supplier shipped direct, and never on files
  uploaded before the tick existed. Our driver's own receipt is never offered. It opens only for a
  BOL on an order the link shows, goes out as `no-store`, and every failure is the same "not
  available".
- **Not leaked on.** The page sets `noindex` and `no-referrer`, so search engines skip it and
  the token is not sent to sites it links to. Its HTML holds the orders, so it goes out as
  `no-store`: no cache keeps it.
- **Fast on a phone.** The website reads the order from the backend, as nobody, and puts it in
  the page's HTML (`apps/web/src/server/order-status.ts`), so it shows before any JavaScript
  arrives, and without it. If the backend is down or takes over 4 seconds the page says it
  couldn't be loaded, and the browser asks once more by itself. Only the requests form needs an
  RPC client, a small one with the customers' RPCs alone (`apps/web/src/rpc/customer-page.ts`),
  loaded on links that take requests.
- **Views.** Staff see how often a link was opened and when last. The browser counts a view once
  it shows the page (`countOrderStatusView`); reading the HTML counts nothing, so email scanners
  and link previews that don't run JavaScript are not mistaken for the customer.
- **Requests** (the old system `PCKt022`, `PCKt023`). A customer's link (never an order's) can be
  created to take requests. Its page then lets the customer ask for a quote, or for a repeat of
  one of their items that has been ordered before, and lists their requests with status and
  staff's reply (`PortalRequestRpcs`, no middleware, `apps/server/src/portal-requests/`). The
  token is the only key: every read and write is filtered by the link's customer, a customer
  code in the payload is ignored, and an item that isn't theirs is refused. Every field has a
  length cap in the contract and the table, quantities are whole numbers up to ten million, a
  quote asks for one to six, and at most 25 requests wait per customer. Nothing is raised by
  itself: staff accept a request on Customer requests (`CustomerRequestRpcs`, behind the
  middleware), which starts a quote or enters the order under the usual rules, or decline it.

**Files too big to attach.** The other thing under `/s/` is a file, not a page: `/s/file/<token>`
opens the one file an email linked to ([email.md](email.md), "Too big to attach"). Its token is
made and kept the same way (`email_links.token_hash`). It works for 30 days, isn't listed or
revoked from a screen, and gives nothing but that file; any that doesn't open gets the same answer.
The website asks the backend's `/emailed-files/<token>` over the service binding, as nobody.

## Roles and permissions

Signing in proves who someone is; their **roles** say what they may do. Roles and the
permissions they grant are fixed in `packages/domain/src/Permissions.ts`:

| Role | Can |
| --- | --- |
| Admin | everything, including users and roles; alone in opening a closed accounting period again (`periods.reopen`) |
| Manager | everything except managing users and opening a closed accounting period again |
| Sales / CSR | edit customers, CRM, specs, quotes and orders; and an item's potential value; view the rest; see selling prices and profit margins, not costs (`margins.view`) |
| Order desk | everything an order passes through: customers, quotes, specs, customer prices, orders, purchase orders, jobs and their paperwork, dies and plates, despatch, and creating and issuing invoices; view the rest; see prices and costs |
| Quoting | edit specs, quotes and samples, customers and CRM, customer prices and price increases; keep what quotes are priced from (`rates.edit`); approve quotes and spec prices; see prices and costs |
| Production / Planning | edit works orders, planning, machines (`machines.edit`), dies and plates, and stock (with adjustments); book production; plan deliveries and despatch; view the rest; no prices or costs |
| Shop floor | view jobs, specs, orders, dies and plates, stock and despatch; book production; no quotes, prices, costs or customer contact details |
| Purchasing | edit suppliers and purchase orders; receive goods; edit stock (with adjustments); decide where a job's board comes from (`purchasing.decide`); view the rest; see costs |
| Warehouse / Shipping | receive goods and return them to the supplier, issue board to jobs, edit stock (with adjustments), despatch; view jobs, specs, orders, dies and plates, suppliers and purchase orders; customer contact details, but no customers, quotes, invoices, prices or costs |
| Accounts | match suppliers' invoices and record their tax and credit notes, create invoices, issue and post them, credit notes and voids, amend issued invoices, the accounting calendar and period end, credit overrides for accounts on stop; edit customers, and set their credit status, credit limit and payment terms (`credit.edit`); the company's tax registration numbers (`company.tax`); view the rest; see prices and costs |
| Read-only | view every area; change nothing; no prices or costs |
| Driver | driver mode only: their own trips, with addresses and phones, and recording deliveries; no prices |
| Outside designer | for someone outside the company who draws for us: the design requests sent to them, with their files and comments; nothing else ([People outside the company](#people-outside-the-company)) |

Every role but Shop floor and Outside designer can see customer contact details
(`contacts.view`); see [Customer contact details](#customer-contact-details).

The roles are sized to the jobs people do, so nobody needs Manager or Admin to do their own
work ([departures.md](departures.md), "Fixed roles, not security groups"). Some permissions
exist to draw those lines:

| Permission | What it separates |
| --- | --- |
| `quotes.view` | Quotes from specs. `estimating.view` shows specs and samples to the floor and the warehouse; quotes, with their prices and customers, need this, which only the office roles hold. |
| `tooling.view`, `tooling.edit` | The die and plate register from jobs. Whoever keeps it can also add files to a spec (its CAD) without being able to change the spec or its other files (`ATTACHMENT_KIND_ACCESS.spec.upload`). |
| `designs.edit`, `designs.draw` | Sending design requests and accepting the drawings (ours) from working on them (the outside designer's: start, ask, add a drawing, send it to be checked). |
| `machines.edit` | Machines, operators' sign-ins and the floor's switches (sheet requests, problems and who they alert) from the rest of setup: the production office's. |
| `goods.receive` | Receiving, and returning to the supplier, from buying (`purchasing.edit`): the warehouse books goods in without being able to raise or change a purchase order. The one receipt `purchasing.edit` allows, to record or to cancel, is of goods a supplier delivered straight to the customer, which add no stock (`directToCustomer`). Board goes to a job with `production.book` or `stock.edit`. |
| `credit.edit` | A customer's credit status, orders paid before shipping, credit limit and payment terms from the rest of the account (`sales.edit`): `createCustomer` and `updateCustomer` refuse a change to those four without it, and the form shows them greyed out. |
| `rates.edit` | What quotes are priced from (the quoting rate tables, board price books, board and roll grades, supplier prices and price changes, supplier contracts for outside processes, the exchange-rate refresh) from the rest of setup. The quoting settings stay `setup.edit`: they hold the approver list. |

Deleting specs for good and archiving old specs in bulk take `setup.edit` (Manager and Admin);
archiving one spec stays with everyone who edits specs.

A user can hold several roles; their permissions add up. Admins give and take them on
**Setup > Users and roles**, which also disables accounts and shows the activity log
(`staff_roles`, `staff_disabled`, `staff_access_audit`).

- **New users wait.** Someone who signs in with Microsoft for the first time has no role and
  sees a "waiting for access" page until an admin gives them one.
- **Roles before the first sign-in.** An admin can give roles to an email that hasn't signed
  in yet (Users tab, "Not signed in yet"). They wait in `expected_staff_roles`, because a role
  needs an `auth_user` row and only a Microsoft sign-in may make one: account linking is off, so
  a user row made in advance would lock its owner out. The first lookup that finds the person
  with no role moves them to `staff_roles` and logs them as that admin's grant
  (`apps/web/src/server/staff-access.ts`). The address must be the one Microsoft 365 reports.
- **`ADMIN_EMAILS`** (a GitHub variable, comma-separated) lists staff who are always admins on
  that deploy: the first time one of them is seen without the admin role, it is given (logged
  with no actor). Under `alchemy dev` the dev sign-in user is always an admin.
- **Nobody locks everyone out.** An admin can't take away their own admin role or disable
  themselves, and the last active admin can't be removed.
- **Disabling** someone deletes their sessions and Claude connections and refuses new sign-ins (a
  Better Auth session hook); their roles are kept for when they are enabled again.
- **Access hours.** An admin can restrict someone to set hours of the day (Setup > Users and
  roles > Preferences, the old system's restricted access), in Vancouver time; an end before the
  start runs past midnight. Outside them the user gets an "Outside your access hours" page and
  no permissions, checked on every call like the disabled flag (`staff_preferences`). An admin
  can't restrict their own hours.
- **Preview as role.** An admin can see RL One as any role (user menu, or the Roles tab).
  The browser sets the `rl-one-preview-role` cookie; the website honours it only for admins
  and sends the previewed role's permissions to the backend, so the preview is exact.

### Dashboards

Each role opens RL One on a dashboard of its own (`apps/web/src/components/dashboard/views.ts`),
built from the same panels, with the work that role acts on first:

| Dashboard | For | Waiting on you | Then |
| --- | --- | --- | --- |
| Overview | Admin, Manager, Order desk, Read-only | every hand-off from quote to invoice | morning numbers, orders by stage, supplier on-time, late, orders taken, sales, load, needs attention, recent orders |
| Sales | Sales / CSR | customer requests, my follow-ups due, quotes out, quotes and items to approve, orders to acknowledge, board decisions sent back, pickups waiting | my orders this week (with each one's production stage), orders I'm following, quote follow-ups due, quotes ready to send, quote figures, orders taken, late, at risk, lead times, order intake, late orders and accounts on stop, recent orders |
| Quoting | Quoting | quotes to approve, customer requests, items to approve, samples to make, to send and out, quotes out | quote figures, orders taken, order intake, recent orders |
| Production | Production / Planning | plan arrears, board decisions to make (if given `purchasing.decide`), jobs with no route, board to issue, jobs to book to stock, lines ready to ship | morning numbers, orders by stage, late, production load, parts below minimum, needs attention |
| Shop floor | Shop floor | board to issue, jobs to book to stock | shortcuts to the machine tablet, bookings, planning board and jobs; late jobs, production load, morning numbers |
| Purchasing | Purchasing, Warehouse / Shipping | board decisions to make, to process and sent back, jobs needing board, bought-in lines to order, goods due in today, PO lines overdue, supplier follow-ups, lines ready to ship, trips today, pickups waiting, proofs of delivery missing | supplier on-time, parts below minimum, late, production load, needs attention |
| Accounts | Accounts | invoices to issue and to post, supplier invoices to post | sales this month, to issue, the accounting period, accounts on stop, net sales, top customers |

- **Several roles, several dashboards.** Someone holding more than one role gets a tab for
  each, opening on the first in the order roles are listed above, or on the tab they last picked
  in that browser (`last-dashboard.ts`); `?dashboard=` picks another.
  Admins and managers can open every dashboard. While an admin previews a role, they get
  exactly that role's dashboard.
- **A dashboard only chooses what to put first.** Permissions still decide what each panel
  shows: a queue (`workQueues`) is null for staff who don't hold the permission of the action
  that clears it (`QUEUE_PERMISSIONS`), and money needs `prices.view` as everywhere else.
- **A driver's home is driver mode**, so the Driver role has no dashboard. Nor has the Outside
  designer, who sees no orders or jobs: their home is the design requests (`/design-requests`).
- **Two roles share a dashboard with another.** The Order desk takes an order from entry to
  invoice, so it opens on the Overview with every hand-off. Warehouse / Shipping opens on
  Purchasing, which has goods due in and what is ready to go out; the buying queues there are
  null for it, as for anyone without the permission.
- **Everyone can arrange their own.** **Customize** shows, hides and reorders a dashboard's
  panels (`PANELS` in `apps/web/src/components/dashboard/layout.tsx`), offering only those the
  user's permissions let them see; the choice is kept per user and dashboard
  (`staff_preferences.dashboards`, `setMyDashboard`, which any signed-in user may call for
  themselves) until they reset it to the role's default. The table above is that default.
  While an admin previews a role they see the role's default and can't customize.

- **A sales rep's own orders.** An admin sets which rep (`rep` code) a person is in Setup ›
  Users › Preferences (`staff_preferences.rep_code`). Sales orders and the Sales dashboard's
  My orders this week then open on the orders of customers with that rep
  (`customers.rep_code`), and switch to every rep's. It only chooses what to show first:
  everyone with `orders.view` can still see every order.

Compact view is another choice each person makes for themselves (`staff_preferences.compact_view`,
`setCompactView`, which any signed-in user may call for themselves; [ui.md](ui.md#compact-view)), and so is what
each person is notified about (`staff_preferences.notifications`, `setNotificationSettings`;
[notifications.md](notifications.md#settings)). Which rep someone is (`staff_preferences.rep_code`) is an
admin's to set, on Setup › Users and roles: it decides what "My customers" means for them
([sales.md](sales.md#following-orders)) and gives them no permission.

How it is enforced:

1. The `/rpc` proxy looks up the user's roles and disabled flag in Postgres on **every call**
   (`apps/web/src/server/access.ts`) and sends their permissions with the user in
   `x-rl-one-user`. Changes take effect on the next call, not after the cookie cache expires.
2. `RPC_PERMISSIONS` (`packages/domain/src/RpcPermissions.ts`) names the permission each RPC
   needs; its type lists every RPC, so a new RPC doesn't compile without an entry. The
   `Authentication` middleware refuses a call without it with `Forbidden { permission }`. A
   few writes two areas share list several permissions, any one of which lets the call in, and
   their handler narrows what each may change: `upsertReferenceCode` and
   `setReferenceCodeActive` take `setup.edit` for every code table, or `invoicing.edit` for the
   income accounts and charge items only (`invoicingCodeKinds`).
3. Handlers blank selling prices for users without `prices.view`, costs and supplier prices for
   users without `costs.view`, a quote's profit margins for users without `margins.view` (an
   item's markups show with either of those two), and customer contact details for users
   without `contacts.view` (each area's `redact.ts`). Quoting, Accounts and Manager have
   `margins.view` with `costs.view`; Sales have it alone, by the owner's decision that reps may
   see margins.
4. The web app hides what the user can't do: sidebar and command-menu entries need their
   `requires` permission (`components/app/nav.ts`), a screen the user can't open shows "no
   access", and screens hide buttons with `useAccess().canCall(rpc)` (`lib/access.ts`). A link to a
   record (`components/links.tsx`) is plain text for somebody who can't open its page; put any other
   link to a screen that needs more than the page it is on in `WhenOpen`, from the same file. It asks
   for the screen's permission, not its RPC's, which can be less: anyone with `purchasing.view` may
   call `listPurchaseInvoices`, but Supplier invoices needs `costs.view`.

### Customer contact details

The plant owner's rule (from rl-erp) is that machine operators never see money or a
customer's contact details. They see the customer's **name and code**, because they label
skids, but not its street addresses, phone numbers, emails, contact people, payment terms,
credit standing or sales history. Prices and costs were already blanked; `contacts.view`
does the same for contact details, and every role but Shop floor and Outside designer holds
it. To let a shop floor user see them (someone loading trucks who needs the address), give
them a second role, such as Warehouse / Shipping, which also lets them despatch.

What a user without it gets (`apps/server/src/shared/Contacts.ts` and each area's redaction):

- **Despatch** (`getDespatch` and the other calls that return a despatch note): the
  delivery and account addresses with only their names; delivery instructions with any
  phone number or email replaced by "[contact hidden]". `listDespatchableLines`: the
  delivery address's name but no city, and no credit status. `getProofOfDelivery` refuses
  with `Forbidden { permission: "contacts.view" }`, since a signed scan shows the
  consignee's address and can't be blanked; the screen hides its View button.
- **Delivery board, trips and collection trips** (`deliveryBoard`, `getTrip` and the other calls
  that return a trip or stop): who each stop is for and when, but no address, town, map
  location, contact, phone or who signed for it. A trip's and courier trip's Google Maps route
  is empty, so its map button doesn't show. Phone numbers and emails in notes and descriptions
  are replaced as above. The delivery zone and post code colour stay.
- **Orders**: `getOrderAcknowledgement` with addresses by name only and no payment terms;
  the order's and acknowledgement's special instructions without phone numbers or emails;
  `getSalesOrder` without the cash-account flag.
- **Job sheet** (`getJobSheet`): addresses by name only (the printed sheet shows none; the
  pallet labels print the delivery address's name), order instructions without phone
  numbers or emails.
- **Quotes** (`getQuote` and the calls returning a quote): no recipients on each send, and
  notes without phone numbers or emails. (Without `prices.view` the prices each send and
  version went out at are blanked too.) No role holds `quotes.view` without `contacts.view`
  today: Shop floor and Warehouse / Shipping don't see quotes at all.
- **Samples** (`listSpecSamples`, `getSamplePackingSlip`): no "requested by" or "replied by",
  which are usually the customer's people, no address it was sent to, and notes without phone
  numbers or emails.
- **Purchasing** (`getPurchaseOrder` and the other calls that return a purchase order): the
  customer's delivery address on a PO delivered to the customer, by name only. No role holds
  `purchasing.view` without `contacts.view` today.
- **Exports** (`exportCustomerContacts`, `exportMarketingContacts`): refused with
  `Forbidden { permission: "contacts.view" }`, since the file is nothing but contact details;
  the Exports screen hides them. A list's Export CSV button writes only the rows the list
  already shows, blanked as on screen.

The customer, contact, delivery address and CRM calls need `sales.view`, which Shop floor,
Warehouse / Shipping and Outside designer don't hold, and the ⌘K search indexes contact
details only for kinds that need it.

## The @rlpackaging.ca lock

- The Entra app is **single tenant**: Microsoft only signs in accounts from RL Packaging's
  directory.
- Better Auth is given that **tenant ID** (not `common`), so it rejects tokens from any other
  tenant.
- A Better Auth **user hook** refuses to create or rename a user outside `@rlpackaging.ca`,
  unless an admin has added that address
  ([People outside the company](#people-outside-the-company)).
- The database is the backstop: `auth_user.email` is lower-case, and a trigger refuses a new
  account, or a change of address, for an address that is neither the company's nor waiting in
  `expected_staff_roles`.

There are no passwords, magic links or other providers, and a session starts only by going
through Microsoft's sign-in page (`disableIdTokenSignIn`, `disabledPaths`). Disabling someone in
Microsoft 365 stops new sign-ins only: also disable them in RL One, which ends what is already
open.

| Limit | Days | Set in `apps/web/src/server/auth-options.ts` |
| --- | --- | --- |
| A session left unused | 7 | `SESSION_IDLE_DAYS`; it is renewed daily while in use |
| A session, however much it is used | 30 | `SESSION_MAX_DAYS`, from signing in |
| A Claude connection ([mcp.md](mcp.md)) | 90 | `CLAUDE_CONNECTION_MAX_DAYS`, from the sign-in it was approved with |

A shorter limit doesn't cut off sessions already past it: they aren't renewed again, so they end
within the 7 days they had left. A revoked session can live up to 5 more minutes in the cookie
cache.

## People outside the company

Someone who works for us but is not staff (the person who draws for us) can be let in with their
own address, and holds the least access there is: one page.

- **Microsoft first.** The Entra app stays single tenant, so the person must be a **guest** of
  RL Packaging's Microsoft 365 directory (Entra → Users → Invite external user). A guest signs
  in through Microsoft with their own account and Microsoft reports their own address.
- **Then an admin adds them** on Setup > Users and roles → **Add someone**, with that address and the **Outside designer** role. Being on that list is what
  lets an outside address sign in: `maySignIn` (`apps/web/src/server/auth-options.ts`) allows a
  company address, an address waiting in `expected_staff_roles`, or one that already has an
  `auth_user` row. Anyone else is refused as before, guest of the tenant or not.
- **Outside roles only.** An outside address can hold only the roles in `OUTSIDE_ROLES`
  (`packages/domain/src/Permissions.ts`), today Outside designer. The Users screen offers such
  a person no other role, the server refuses any other (`AccessRepo.setRoles`,
  `setExpectedRoles`), and a check on `expected_staff_roles` refuses an outside address waiting
  for anything else. A company address can hold any role, Outside designer included.
- **What they get.** `designs.view` and `designs.draw`: the design requests we send them
  (`/design-requests`), with their files and comments, the bell and their own notification
  settings. A request names the customer, for the drawing's title block, but not the account's
  code. Every holder of the role sees every request.
- **What the server refuses them.** `isOutsideOnly` (`packages/domain/src/Permissions.ts`) is true
  of someone who holds an outside role's permissions and no more. What any member of staff may read
  (`signedIn` in `RPC_PERMISSIONS`: the staff list, company settings, suppliers' contracts, lookups,
  search, History) is closed to them, but for the calls listed in `OUTSIDE_RPCS`. A new `signedIn`
  RPC is closed to them until it is added there, and `apps/server/test/access.test.ts` compares
  the whole list. Claude connections get no permissions either (`apps/web/src/server/bearer.ts`).
- **What the screen shows.** A shell of its own (`components/app/outside-shell.tsx`): no sidebar,
  no search, no page editing; any other address says they have no access. An admin can look with
  **Preview as role**. A colleague who holds the role beside a staff role is staff, and sees RL One
  as usual.
- **Taking it away.** Disable them on Users and roles, as for staff; removing their guest
  account in Microsoft 365 stops new sign-ins only.

## Microsoft Entra app

Register it once at [entra.microsoft.com](https://entra.microsoft.com) → Applications → App
registrations → New registration:

- **Supported account types:** this organizational directory only (single tenant).
- **Redirect URIs (Web):** `<site>/api/auth/callback/microsoft` for each site:
  - `http://localhost/api/auth/callback/microsoft` (local dev; Microsoft ignores the port on localhost)
  - staging: `https://staging.rl-one.com/api/auth/callback/microsoft`
  - production: `https://rl-one.com/api/auth/callback/microsoft`

  (The sites' `workers.dev` addresses only redirect to these: [ci.md](ci.md#domains).)
- **API permissions:** the default `User.Read` is enough. Grant admin consent if users can't
  consent themselves.
- **Certificates & secrets:** a client secret lasts at most 24 months. Sign-in stops when it
  expires, so note the date and rotate it before then.

Then set, in GitHub (Settings → Secrets and variables → Actions):

| Name | Kind | Value |
| --- | --- | --- |
| `MICROSOFT_CLIENT_ID` | variable | Application (client) ID |
| `MICROSOFT_TENANT_ID` | variable | Directory (tenant) ID |
| `MICROSOFT_CLIENT_SECRET` | secret | the client secret's value |

Until all three are set, the sign-in page says Microsoft sign-in isn't configured. To try it
locally, put the same three in `.env` before `pnpm dev`.

Email from orders@rlpackaging.ca uses a second Entra app, "RL-One Emails", in the same tenant
(`MAIL_CLIENT_ID`, `MAIL_CLIENT_SECRET`): it can only send as that shared mailbox and plays no
part in sign-in. Never reuse one app's keys for the other ([email.md](email.md)).

## Local dev and tests

`alchemy dev` (`pnpm dev`, `pnpm e2e`) needs no Microsoft app. The sign-in page shows a **Dev
sign-in** button that signs in as `zz-dev@rlpackaging.ca`, an admin.

The browser tests sign in through `POST /api/test/sign-in`:

- under `alchemy dev` it is always allowed;
- on staging it requires the `x-test-sign-in-secret` header to match `TEST_SIGN_IN_SECRET`;
- on production it doesn't exist (404).

It takes `{ email?, roles? }` and gives the user exactly `roles` (default `["admin"]`; `[]`
leaves them waiting). `pageAs(browser, roles)` in `apps/e2e/tests/auth.ts` opens a page as a
user holding given roles; server tests run a call as a role with `asRoles(...)` from
`apps/server/test/support.ts`.

Server tests set the `x-rl-one-user` header directly
(`RpcClient.withHeaders`; see `apps/server/test/customers.test.ts`).

## Changing the auth tables

`apps/server/migrations/20261212000000_auth.sql` (and `20270105000000_mcp_oauth.sql` for the
OAuth server's tables) matches the options in
`apps/web/src/server/auth-options.ts`. If you change those options or add a Better Auth plugin
that brings tables, add a new migration. `apps/web/test/auth-schema.test.ts` fails until the
database matches what Better Auth expects.
