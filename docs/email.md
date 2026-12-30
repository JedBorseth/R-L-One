# Email

RL One sends email itself for quotes, from the quote send dialog's **Email from orders@**
(`emailQuote`), and for proofs of delivery: by itself when our driver confirms an all-good
delivery to a customer switched on, or from the BOL's **Email proof of delivery**
(`emailProofOfDelivery`). Staff also email invoices, acknowledgements, purchase orders, pickup
notices, supplier quote requests and price increase letters ("Documents staff email"). Everything
it sends goes **from orders@rlpackaging.ca, and never from anything else** (the owner's rule). Alerts and @mentions are not email (docs/notifications.md).

## How it sends

`apps/server/src/mail/Mailer.ts` is the one way out. It sends plain text, with any files
attached, through Microsoft Graph
(`POST /v1.0/users/orders@rlpackaging.ca/sendMail`, kept in the mailbox's Sent Items) with an
app-only token from the "RL-One Emails" Entra app (client credentials, scope
`https://graph.microsoft.com/.default`). The token is kept until five minutes before it expires,
per Worker isolate; a token Microsoft refuses (401) is fetched again once.

- **The sender is a constant** (`MAIL_FROM`). No RPC takes a from address, and nothing reads one
  from a setting or from the signed-in user.
- **The sender's own address is copied and replied to.** Whatever a person presses send on, a
  proof of delivery included, carries them in Cc and Reply-To (`senderCopy`). It is the address
  they sign in with, never one a request names. Nobody is copied who is already addressed. A
  proof of delivery RL One sends by itself copies nobody, and its Reply-To is orders@.
- **The app can't send as anyone else either.** Exchange's RBAC for Applications lets the Entra
  app send only as the orders@ shared mailbox; any other sender gets 403 `ErrorAccessDenied`.
- **It is not the sign-in app.** Staff sign-in uses its own Entra app ([auth.md](auth.md)); the
  mail app's keys are never used for sign-in, nor the other way round. Both live in the same
  tenant (`MICROSOFT_TENANT_ID`).

## By stage

| Where | Mail keys | What happens |
| --- | --- | --- |
| `alchemy dev`, CI, browser tests | none | nothing goes to Microsoft; the message is logged and the attempt recorded as "Not sent: email isn't set up here" |
| staging | set | emails (and copies) only @rlpackaging.ca addresses; any other is logged and held back, and an email with none of ours is not sent at all, so staging can never email a customer |
| production (`ALCHEMY_STAGE=prod`) | set | emails everyone it is addressed to |

The backend reads `MAIL_CLIENT_ID`, `MICROSOFT_TENANT_ID`, `MAIL_CLIENT_SECRET` and
`ALCHEMY_STAGE` in its init, so a deploy binds them to the backend worker only; the website
worker never gets them (docs/ci.md, "Credentials and state"). A local `.env` with the mail keys
behaves as staging.

## Attachments

A `MailMessage` can carry `attachments` (a name, a MIME type and the bytes); Graph gets them as
`#microsoft.graph.fileAttachment` items in the same `sendMail` request. Graph takes files
inline only in a request under 4 MB, so the mailer refuses attachments over 3 MB once
base64-encoded (`MAX_ATTACHMENTS_BYTES`) with `MailFailed`, before calling Microsoft. Larger ones
would need an upload session, which needs a draft in the mailbox: more than the app's one
permission (send mail) allows. So a file too big to attach goes as a link instead.

### Too big to attach

When the files of a document staff email come to more than 2.2 MB (`EMAIL_ATTACHED_MAX_BYTES`),
the largest go as links, one after another, until the rest fit (`goesAsLink`, which the dialog
and the server both ask). The dialog says which before anything is sent. The email then ends with
the file's name and `<site>/s/file/<token>`.

- A link opens that one file, without signing in, for 30 days (`EMAIL_LINK_DAYS`); the email says
  until when. Anyone who has it can open it, as with an attachment that is passed on.
- The token is 32 random bytes and only its SHA-256 is kept (`email_links`,
  `mail/EmailLinks.ts`), as for order-status links. The email's own record says "(link)" in its
  place. A link is kept only once the email has gone.
- A PDF made for the email is stored for the link alone and let go when it runs out
  (`file_purges`). A PO's own file is linked where it is already stored.
- The website answers `/s/file/<token>` (`server/emailed-file.ts`), and says the same "not
  available" of any that doesn't open.
- A PDF comes in the request, so it has a limit of its own: 12 MB (`EMAIL_PDF_MAX_BYTES`). Over
  that the dialog refuses it, and says to send fewer at once or from one's own mailbox.

## The record

Every email and every attempt is a row of `email_sends`: the document (`document_type`: `quote`
with the quote's id; `despatch` (a proof of delivery) or `pickup` with the BOL number; `invoice`
with the invoice or credit note number; `acknowledgement` with the order number;
`purchase_order` with the PO number; `supplier_request` with the request number;
`price_increase` with the increase's id and whose letter it is in `customer_code`), whether RL One sent it by itself (`automatic`), the sender,
who it was addressed to, copied to (`cc`) and who staging held back, where replies go (`reply_to`,
empty for orders@), the subject and body, the names of the files attached, the outcome (`sent`, `logged`, `failed`) with why, who pressed send and when. An email of several invoices
or POs is a row for each. A quote's
emails show in its **Sent log** (History tab): a send RL One emailed says "Emailed from orders@";
one that did not go out shows why.

## Emailing a quote

`emailQuote` runs every check and write of a send first (the lock, the two follow-up tasks, the
resend rules: what `sendQuote` does) in a savepoint, with the notifications it raises held back.
Then it sends. Only once Microsoft has taken the email is the send kept and its notifications
released; if it did not go out (not set up, staging held back everyone, Microsoft refused or
couldn't be reached) the savepoint is undone and only the attempt is recorded, and the dialog
says "Nothing was recorded on the quote". A quote that can't be sent (won, lost, unpriced,
waiting for approval) is refused before anything is emailed. It is in `SAVES_ONCE`, so a second
press after a lost answer doesn't email twice.

The body is the text **Copy quote text** gives, which staff can change. The customer's copy
goes with it as `Quote <number>.pdf`. When Send is pressed, the browser makes the same PDF
the print page shows, and sends its bytes in the request (`pdf`, base64). The contract refuses
anything that is not a PDF, or a file over 1.5 MB (`QUOTE_PDF_MAX_BYTES`): about 2 MB once
encoded, well under the mailer's 3 MB. A quote's PDF is about 30–50 KB. Staff whose role can't
print the customer's copy (it shows selling prices and the workings) send the text alone. The
sender is still orders@ whatever the request says: the request has no sender field.

## Documents staff email

Each is emailed from a button on its own page. None is ever sent by itself.
[departures.md](departures.md), "Staff email invoices, acknowledgements, POs and pickup notices",
has the decision.

| Document | RPC | Who may | Refused when | Once it has gone |
| --- | --- | --- | --- | --- |
| Invoices, credit notes | `emailInvoices` | `invoicing.edit` | one is pending or void, or another customer's; the customer requires the signed BOL and it isn't with it | each counts as sent (`invoice_sends`), as **Mark sent** does |
| Acknowledgements | `emailOrderAcknowledgements` | `orders.edit` | one is another customer's; a cancelled order's goes like any other | each marked sent, as **Mark sent** does |
| Purchase orders | `emailPurchaseOrders` | `purchasing.edit` | one is cancelled, or another supplier's; a file picked is gone or an old revision | each PO's send is recorded with its files, which locks it |
| Pickup is ready | `emailPickupReady` | `despatch.edit` or `orders.edit` | not marked ready, picked up already, not a pickup | – |
| Supplier quote request | `emailSupplierRequest` | `purchasing.edit` or `estimating.edit` | cancelled; a file is gone or an old revision | marked sent, as **Mark as sent** does |
| Price increase letter | `emailPriceIncreaseLetter` | `prices.edit` or `estimating.edit` | the increase isn't approved, or changes no price of the customer's | – |

The dialog (`components/email/document-email-dialog.tsx`) opens with who it goes to, a subject and
a message to change, and the PDF as it will go, made in the browser by the document's own print
code. It is attached under the name it downloads as: an invoice's has the customer's PO, the items,
the number and the date, so the browser sends it (`pdfName`). The sender must see everything that PDF prints (`EMAILED_DOCUMENT_SIGHT`), or a price they
can't see would go out blank. The bytes go in the request. A supplier quote request has no PDF:
its text is the email, and the files on the request go with it. A PO's other files are attached by the
server from the PO itself: a tooling PO starts with its CADs and artwork ticked, any other PO with
nothing ticked, since its files may be RL's own.

**Several at once.** Invoices ticked in the register, and POs or orders (their acknowledgements)
ticked in the list or in a print run, are emailed one email for each customer or supplier, with all of theirs in one PDF (at most
50). So are the letters of a price increase, one for each customer. The dialog shows the emails
one after another ("Email 2 of 5"), each to look over and **Send email** or **Skip**: there is no
button that sends them all unseen. Acknowledgements are offered to everyone who placed one of the
orders when nobody is marked. An invoice whose customer requires a signed BOL that isn't in
yet is left out and named.

All of them work as `emailQuote` does (`emailDocument` in `mail/emailRecords.ts`): the record is
written in a savepoint and kept only once Microsoft has taken the email, the attempt is kept
either way, and every one is in `SAVES_ONCE`. Claude can't run them ([mcp.md](mcp.md)).

`getDocumentEmailing` answers who a document is offered to and every email of it so far. An
invoice counts as emailed when it has an `email_sends` row of type `invoice` whose outcome is
`sent`, and as sent, however it went, when it has an `invoice_sends` row
([finance.md](finance.md)).

### Who gets which

The first of these with an email address, and everyone at that step:

| Document | Marked contact | Then |
| --- | --- | --- |
| Invoice, credit note | **Invoices and credit notes** (`contacts.gets_invoices`) | the account's own email |
| Acknowledgement | **Order acknowledgements** (`contacts.gets_acknowledgements`) | who placed the order, then the account's own email |
| Pickup is ready | **Ready for pickup** (`contacts.gets_pickup_notices`) | the delivery address's contact, who placed the order, the item's contact, the account's own email |
| Purchase order | **Gets purchase orders** (`supplier_contacts.gets_purchase_orders`) | the supplier's PO email, else its own email |
| Supplier quote request | **Gets quote requests** (`supplier_contacts.gets_quote_requests`) | the supplier's PO email, else its own email |
| Price increase letter | **Price increase letters** (`contacts.gets_price_letters`) | the account's own email |

An account's one email field often holds several addresses: each is offered. Staff without
`contacts.view` are shown no addresses.

## Proof of delivery

When our driver confirms a delivery in driver mode, the phone sends a customer's copy beside
the receipt: the signature without the photo. Once the delivery is saved (`afterCommit`, after
the phone has its answer), an all-good delivery to a customer whose **Email proof of delivery**
is on is emailed to the delivery address's contact email, else the order's contact, with that
copy attached. A delivery sent again from the phone's queue emails nothing more. A short,
damaged or refused delivery goes only from the BOL's **Email proof of delivery**
(`despatch.edit`, in `SAVES_ONCE`), which also sends one again, with a copy and the replies to
whoever pressed it. One sent by itself takes its replies at orders@. With no email address nothing
is sent and the attempt says "Proof of delivery not emailed: no email address". A carrier's
scan is never emailed. The BOL lists every email and attempt under Proof of delivery.
[transport.md](transport.md), "Emailing the proof of delivery", has the rules.

## Reusing it

Another document sends with `emailDocument` and its own `document_type`, after `checkedMessage` has checked what staff typed.
