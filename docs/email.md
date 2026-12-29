# Email

RL One sends email itself for quotes, from the quote send dialog's **Email from orders@**
(`emailQuote`), and for proofs of delivery: by itself when our driver confirms an all-good
delivery to a customer switched on, or from the BOL's **Email proof of delivery**
(`emailProofOfDelivery`). Everything it sends goes **from orders@rlpackaging.ca, and never from anything
else** (the owner's rule). Alerts and @mentions are not email (docs/notifications.md).

## How it sends

`apps/server/src/mail/Mailer.ts` is the one way out. It sends plain text, with any files
attached, through Microsoft Graph
(`POST /v1.0/users/orders@rlpackaging.ca/sendMail`, kept in the mailbox's Sent Items) with an
app-only token from the "RL-One Emails" Entra app (client credentials, scope
`https://graph.microsoft.com/.default`). The token is kept until five minutes before it expires,
per Worker isolate; a token Microsoft refuses (401) is fetched again once.

- **The sender is a constant** (`MAIL_FROM`). No RPC takes a from address, and nothing reads one
  from a setting or from the signed-in user.
- **The app can't send as anyone else either.** Exchange's RBAC for Applications lets the Entra
  app send only as the orders@ shared mailbox; any other sender gets 403 `ErrorAccessDenied`.
- **It is not the sign-in app.** Staff sign-in uses its own Entra app ([auth.md](auth.md)); the
  mail app's keys are never used for sign-in, nor the other way round. Both live in the same
  tenant (`MICROSOFT_TENANT_ID`).

## By stage

| Where | Mail keys | What happens |
| --- | --- | --- |
| `alchemy dev`, CI, browser tests | none | nothing goes to Microsoft; the message is logged and the attempt recorded as "Not sent: email isn't set up here" |
| staging | set | emails only @rlpackaging.ca addresses; any other is logged and held back, and an email with none of ours is not sent at all, so staging can never email a customer |
| production (`ALCHEMY_STAGE=prod`) | set | emails everyone it is addressed to |

The backend reads `MAIL_CLIENT_ID`, `MICROSOFT_TENANT_ID`, `MAIL_CLIENT_SECRET` and
`ALCHEMY_STAGE` in its init, so a deploy binds them to the backend worker only; the website
worker never gets them (docs/ci.md, "Credentials and state"). A local `.env` with the mail keys
behaves as staging.

## Attachments

A `MailMessage` can carry `attachments` (a name, a MIME type and the bytes); Graph gets them as
`#microsoft.graph.fileAttachment` items in the same `sendMail` request. Graph takes files
inline only in a request under 4 MB, so the mailer refuses attachments over 3 MB once
base64-encoded (`MAX_ATTACHMENTS_BYTES`) with `MailFailed`, before calling Microsoft. Any
document can attach its file the same way.

## The record

Every email and every attempt is a row of `email_sends`: the document (`document_type`: `quote`
with the quote's id, or `despatch` with the BOL number), whether RL One sent it by itself
(`automatic`), the sender, who it was addressed to and who staging held back, the subject
and body, the outcome (`sent`, `logged`, `failed`) with why, who pressed send and when. A quote's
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

## Proof of delivery

When our driver confirms a delivery in driver mode, the phone sends a customer's copy beside
the receipt: the signature without the photo. Once the delivery is saved (`afterCommit`, after
the phone has its answer), an all-good delivery to a customer whose **Email proof of delivery**
is on is emailed to the delivery address's contact email, else the order's contact, with that
copy attached. A delivery sent again from the phone's queue emails nothing more. A short,
damaged or refused delivery goes only from the BOL's **Email proof of delivery**
(`despatch.edit`, in `SAVES_ONCE`), which also sends one again. With no email address nothing
is sent and the attempt says "Proof of delivery not emailed: no email address". A carrier's
scan is never emailed. The BOL lists every email and attempt under Proof of delivery.
[transport.md](transport.md), "Emailing the proof of delivery", has the rules.

## Reusing it

Order acknowledgements and supplier quote requests can send through the same `Mailer` (yield it,
send a `MailMessage`) and record an `email_sends` row with their own `document_type`. Emailing
purchase orders waits on the owner (go-live questionnaire U5, U6, U13).
