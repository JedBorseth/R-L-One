# Comments, mentions and notifications

Staff talk about a record on the record itself, like the comments on a Trello card: a rep tells
the estimator "customer X says we need 4% off to win this" on the quote, and despatch asks
"@Austin can we deliver today?" on the order. Typing `@` and a name mentions someone, and they
are told: on the **bell** at the top right of every screen, and as a **push notification** on
each phone or computer where they turned notifications on. RL One can be installed as an app
(a PWA) for that. The bell also carries CRM follow-ups: someone given a follow-up by somebody
else is told, and each working morning everyone is reminded of the follow-ups that fell due
([Follow-ups](#follow-ups)). Anyone can also [watch](#watching) a record, to hear of every
comment and key change on it, and each person chooses [what they are told](#settings). An admin can send
[a staff alert](#staff-alerts), to everyone or to the roles and people they pick.

## Comments

Every customer, supplier, item, quote, sales order, job, purchase order, BOL, invoice, trip,
goods receipt, supplier invoice, customer return, return to a supplier, CRM task, complaint and
quote request takes comments (`COMMENT_KINDS`, `packages/domain/src/Comment.ts`). They show:

- on a record's page, as the **Comments** tab, with the count on the tab
  ([ui.md](ui.md#record-pages)); a notification's link (`#comment-12`) opens it at the comment;
- on the **Delivery schedule** and **by day**, as a comment button on each row: a delivery is
  talked over on its sales order, so the row's comments are its order's;
- on each trip card on the **Trips** board, each row of **CRM tasks**, and each return to a
  supplier. Their notifications open the page they are on and the comments with it: a CRM task's
  opens `/crm?task=12`, that task alone.

A comment is plain text up to 4,000 characters. Its author can change it (it then says
"edited") or delete it (with the notifications it sent). Comments are kept in `comments`, keyed
by the record's kind and the key its page uses (a code, an item number or a document number);
a customer's or supplier's new code takes its comments along (`comments_follow_code`).

Anyone who may open the kind of record may read and add its comments
(`COMMENT_KIND_PERMISSIONS`: the permission that opens it, as for History, and
`despatch.view` for trips). Commenting changes nothing on the record, so read-only staff can
join in. The calls are writes on a read permission (`WRITES_ON_READ_PERMISSION`), so they run
as the user like every other write.

## Mentions

Typing `@` and part of a name in a comment box suggests staff from the directory (everyone who
has signed in and is not disabled), as the other staff fields do. Picking one writes
`@Their Name`; the browser sends the emails of the people still named in the text when the
comment is posted, and the comment keeps them (`comment_mentions`). The text shows each
mention highlighted.

## Who is notified

When a comment is posted:

1. **Everyone it mentions**, as "mentioned you".
2. **Everyone already in the conversation**: who commented on the record before, or was
   mentioned there, as "commented on". So when Angela asks Austin something and Austin
   answers, Angela hears of it without being mentioned.
3. **Everyone [watching](#watching) the record**, also as "commented on".

Each person is told once: a mention beats a reply, and a reply beats watching. Someone who
turned replies off ([Settings](#settings)) but watches the record is told as a watcher.

Never the author, never a disabled account, and never anyone whose roles don't open the kind of
record: a mention of someone who can't open it is kept in the text, and the author is told
they weren't notified. A changed comment notifies only the people it newly mentions.

Adding, changing or deleting a comment is in the record's History, with its old words
([change-history.md](change-history.md#files-and-comments)).

## Watching

Anyone who may open a record may watch it, and stop: every kind that takes comments. The
**Watch** button (then **Watching**) sits beside a record page's tabs (`RecordTabs`) and above
the comments everywhere else (`CommentThread`: the sheets on the schedule and trips), and the
comments say who watches ("Watched by you and ZZ Watcher"). The **star** on an order in a list is
the same thing ([sales.md](sales.md#following-orders)). Watchers are told about every new
comment, and about these **key changes**, as "updated" with what changed:

| Record | Changes |
| --- | --- |
| Quote | submitted for approval, approved, sent back for changes, rejected, sent, won, lost, put back to draft |
| Sales order | confirmed (its acknowledgement first marked sent), complete, cancelled, reopened; and [in the plant](#an-order-in-the-plant) |
| Job | started, completed, cancelled, reopened |
| Item | approved, marked dead, a sample of it made ([its requester hears too](#a-sample-made)) |
| BOL | delivered, delivered short, damaged or refused (what the driver recorded), not delivered, cancelled |
| Trip | on the road, done |
| Purchase order | goods received (each receipt), a receipt cancelled, completed, cancelled, reopened |
| Invoice | issued, voided |
| Customer | put on stop, taken off stop |
| Supplier, goods receipt, supplier invoice, return either way, CRM task | none: comments only |

RL One has no "on hold" for an order; a held account is its customer going on stop. An order
completes when nothing is left to despatch. Other edits (a date, a price, a note) tell no
watcher; they are in the record's History. Production hears of those that change a job
([Jobs the office changes](#jobs-the-office-changes)).

### An order in the plant

Whoever watches a sales order also hears what happens to it after that, told of the order and
opening it: "Job 1001 started", "Job 1001 completed", "Shipped on BOL 34", then "Delivered",
"Delivered short", "Delivered damaged" or "Refused at the door", and "BOL 34 cancelled" when it did
not ship after all. A kit's component jobs are its order's too. Goods bought for the order, or for
one of its jobs, are "Goods arrived on PO 56", and "Goods receipt cancelled on PO 56" if that is
taken back. A sundry PO entered for the order counts too. Goods the supplier took straight to the
customer are "The supplier delivered PO 56 to the customer", and a supplier's new date after the day
the order is due is "Goods on PO 56 are now expected after the order is due" (when the ETA is set,
`ExpectedDeliveries.ts`).

- Still one notification a call: the despatch that finishes an order is "Shipped on BOL 34.
  Complete: nothing left to despatch".
- Someone who watches both the order and the job (or BOL) hears it once, of the order. People
  watching only the job or BOL hear what they always did.
- It covers changes, not comments: a comment on the job tells the job's watchers.
- A job's page shows **Watching order** to someone who watches its order
  (`RecordWatch.throughOrderNo`); stopping there stops the order.

The triggers are `order_changes_noted` (migration `20270116400000`) and, for goods received,
`goods_received_noted` (`20270212135123`); they call `note_order_change`, which adds the job or BOL to what `note_record_change` keeps. The words are
in `ORDER_CHANGES` (`ChangeNotices.ts`).

### A sample made

When the job making a sample is completed, whoever asked for it is told "Sample made on job
1001", opening the item, whether or not they watch it. The request keeps who that is
(`spec_samples.requester_id`): the one active member of staff its "Requested by" names, else
whoever logged it, since a customer's own person can't be told here. The trigger is
`sample_made_noted`, which notes it as an order's change is noted; `ChangeNotices.ts` finds the
requester from the job.

### Other rules

The same rules hold as for comments: never whoever did it, never a disabled account, and never
anyone whose roles don't open the record (someone who moves to another job stops hearing at
once, and hears again if they come back). And:

- **One call, one notification.** Whatever one call changed among the records someone watches
  comes as a single notification: cancelling an order that cancels its job is "Cancelled. Also
  Job 12: Cancelled", and marking 40 acknowledgements sent is "40 orders", opening the list. A
  record changed twice in one call is told as it ended up.
- **A follow-up beats the change that raised it**: sending a quote someone else wrote gives
  them its follow-up, so they aren't also told it was sent.
- **Stopping sticks.** The row stays in `record_watches` with `watching` false, so watching
  automatically ([Settings](#settings)) never starts it again; only clicking Watch does. It
  doesn't take someone out of a conversation they are in: replies still reach them, unless
  they turn replies off.
- A customer's or supplier's new code takes its watchers along (`comments_follow_code`); a
  deleted record takes its watches with it.

How a change is noticed: triggers on the status columns (`changes_noted`, migration
`20270114600000`) call `note_record_change`, so every way a status changes counts, whichever
service wrote it. It keeps the change in a transaction-local setting (`rlone.record_changes`),
and only when somebody else watches the record. At the end of every call that writes,
`Authentication.ts` has `ChangeNotices.send` read it back and tell the watchers, inside the
call's transaction: a save that is undone tells nobody, and a problem telling people is logged
without undoing the save. The importer, the seed and SQL run by hand tell nobody.

To add a change: note it in the trigger, and put it in words in `RECORD_CHANGES`
(`apps/server/src/watching/ChangeNotices.ts`) and the table above.

### Board decisions sent back

A board decision is handed between two people, so each is told when it comes back to them,
without watching anything (Trello card 113). They come as an "updated" (`change`) notification
on the job, so the **Changes** setting turns them off:

- **Sent back.** When the decider sends a decision back with a question, whoever sent the job
  for the decision is told ("Board decision sent back to the office: …"), opening Board
  decisions on **Sent back**.
- **Sent again.** When the office answers and sends it again, whoever sent it back is told the
  answer, opening Board decisions on **Awaiting decision**.

Never whoever did it, never a disabled account, and never anyone who can't open Board decisions
(`purchasing.view`). `BoardDecisions.tell`, `apps/server/src/purchasing/BoardDecisions.ts`.

## Settings

Each person sets what they are told about, for themselves: **Notification settings**, from the
gear on the bell, their name at the bottom of the sidebar, or ⌘K. One row for each kind of
notification (mentions, replies, comments on records you watch, changes to records you watch,
follow-ups given, follow-ups due, problems, approvals and requests for your role, new jobs, customer requests, staff alerts), each with two switches: the **bell**, and **push** to their
devices, which needs the bell on. Everything starts on. Mentions and alerts always reach the bell and only
their push turns off (`ALWAYS_ON_BELL`), so nobody misses being asked something directly or what
everyone should see.

**Watch records automatically when I…** create one (quotes, sales orders and items), comment on
one, or get a new sales order from one of my customers: all start off. The last is offered only to
someone an admin linked to a rep code (`staff_preferences.rep_code`, Setup › Users and roles): a
trigger on `sales_orders` (`record_watches_rep`) watches each new order of a customer with that rep.
Orders the importer or the seed brings in watch nothing for anybody.

**Watching**, the other tab, lists everything they watch, latest first, to open or stop.

The settings apply when a notification is made, on the server (`NotificationRepo.notify`):
turning a kind on later brings nothing back. They are kept in `staff_preferences.notifications`
as what differs from the defaults (`DEFAULT_NOTIFICATION_SETTINGS`).

## Follow-ups

CRM tasks, including the follow-ups a sent quote raises ([quoting.md](quoting.md), "CRM"),
reach the bell two ways:

- **Given to you** ("Angela gave you a follow-up on Quote 1234 · ZZ Boxes Ltd"): when someone
  creates a task for you, hands one over, raises your next one while completing theirs, or
  sends a quote you wrote, so its follow-up is yours. Tasks you give yourself tell no one. A
  quote's two follow-ups tell you once, of the first.
- **Due** ("Follow-up due on …"): every working day at 15:00 UTC (7am in Vancouver in winter,
  8am in summer) RL One reminds each person of their open follow-ups due that day, and of any
  that fell due since its last run (Monday brings the weekend's). Each due date is reminded
  once; moving a task to another day reminds again on that day. Follow-ups already overdue
  when this started count as reminded, so nobody got the backlog at once. Several reminders
  are one push: "3 follow-ups due today".

Each notification says what the task is, when it is due and its notes, and opens the quote it
follows up, or the person's follow-ups on the CRM tasks screen. Completing a task takes back its
unread notifications, and handing it to someone else takes back the previous person's. As with
comments, someone disabled, or whose roles can't open the quote (or CRM tasks), isn't told.

## Problems from the shop floor

When a shop floor tablet reports a problem ([floor-problems.md](floor-problems.md)), the people
set for that kind of problem on Setup › Machines are told ("Problem reported on Job 1234 · AOL"),
with the kind, whether the machine is stopped, the operator, the board's supplier and PO or the
die's or plate's number, whether there is a photo, and the note. It opens the problem on Shop
floor problems, ready to answer. With nobody set for a kind, everyone with the Admin,
Manager or Production role is told. Someone who
can't open jobs isn't. They are the **Problems** row in the settings.

## Deliveries

When a delivery is recorded as short, damaged or refused, or a carrier's or pickup load as not
delivered, the customer's rep (the person whose preferences hold the customer's rep code) and
whoever entered the BOL's orders are told, with what went wrong. It comes under **Problems** too.
Whoever watches the BOL or one of its orders is told as a watcher instead, once. With nobody of
either kind, everyone with the Sales or Order desk role is told. Recording a customer return tells the Accounts
role that it is to credit, under **Problems** as well. Marking a pickup **Ready for pickup** tells the
same people, under **Changes to records you watch**
([transport.md](transport.md), "Deliveries with a problem", "Returns to credit" and "Ready for pickup").

## New jobs

When a save raises jobs (an order entered, a quote converted, lines added, a stock job), everyone
with the **Production** role hears of them, so planning starts without watching a list: "Job 1001 ·
ZZ Boxes Ltd", or one notification for them all ("3 jobs", opening Production). A kit's component
jobs count with their kit. Never whoever
raised them, never a disabled account; other roles can see the jobs but aren't told. **New jobs**
is its own row in the settings, on the bell and not pushed unless someone turns push on. The
works order inserts note themselves in the transaction (`JobFactory`), and
`apps/server/src/watching/newJobs.ts` sends the notices at the end of the save.

A job that makes scrapped goods again says so: "Replacing returned goods: 150 of ZZ100.1, due
Jun 1" ([sales.md](sales.md#goods-made-again)).

## Jobs the office changes

Production plans and runs from a printed job sheet, so a change to an order that reaches its job is
told to everyone with the **Production** role, except whoever made it:

- the line's quantity or due date was amended, whether the job followed ("Quantity 1,000 → 700.")
  or was left ("The order is now for 800, was 700; the job still makes 700.");
- the line's item changed;
- **Exact quantity**, **Disposable pallets** or **V on flats** was added or taken off;
- the line was cancelled, or cut to what had shipped with its job closed: "Take its job sheet off
  the floor."

When a due date moves and steps of the job are still planned after it, the notice names them: "A step
is planned after 01/08/27: Guillotine on 01/14/27" (`plannedAfterDue`). The plan itself does not
move, and whoever amends the line sees the same words before saving.

"Reprint its job sheet: the printed copy is out of date." follows when the change voided a printed
copy. `voidJobSheet` does that: the job then has `job_sheet_void_note` and no
`job_sheet_printed_at`, which the job page, the plan and the tablets show as **Reprint needed**
until it is printed again. A due date voids the copy only while the job has not started: once it
runs, the date on the paper steers nothing.

It comes as an "updated" (`change`) notification on the job, so the **Changes** setting turns it
off. One call sends one, however many jobs it changed. The services note the job as they change it
(`noteJobChange`, `apps/server/src/production/jobChanges.ts`), and `changedJobNotices`
(`apps/server/src/watching/newJobs.ts`) sends the notice at the end of the call.

### Goods due after the job runs

Purchasing moving the day a PO line is expected sends the same notice when it leaves a job planned
to run before its goods are in: "Its board (PO 123) is now due 01/14/27, after it is planned on
Guillotine on 01/12/27", or the same for work due back from a supplier after the next step starts.
Only what the change made late, or later, is said; a job with the sheets it needs in stock is not
waiting (`tellingLateArrivals`, `apps/server/src/production/lateArrivals.ts`). The rule is
`arrivesAfterRun` in `packages/domain`: goods due on the day of the run are in time. The planning
card is red and the job is in **At risk** for as long as it stays so.

## Quote approvals

Approving a quote ([quoting.md](quoting.md), "Approval") passes between people who don't watch it,
so each is told when it is their turn:

- **Submitted.** Every approver who can approve hears of it ("Approval of Quote ZZ1001 · ZZ Boxes
  Ltd", "Luke submitted it for your approval: …"). While none of the named approvers can, everyone
  who may approve quotes does.
- **Answered.** Whoever wrote it, priced it and submitted it hear that it was approved, sent back,
  rejected or withdrawn, by whom, with the comment; or that it no longer needs approval.
- **A price cut on an order.** The same people hear of an order line typed below its quoted price,
  with the reason, and whether it waits for them ([sales.md](sales.md), "A price below the quoted
  one"). Whoever typed it hears the answer. `apps/server/src/sales/OrderPriceCuts.ts`.
- **Still waiting.** On the same morning run as the follow-ups, each approver is reminded of the
  quotes submitted before that day that still wait: one notification for them all ("3 quotes",
  opening Quotes → Needs my approval), which replaces an unread one from the day before. A run
  repeated the same day sends nothing.

Never whoever did it, never a disabled account. **Approvals and requests for your role** is its row in the
settings. Someone who also watches the quote hears each step once. When a quote's approval moves
on, or it is deleted, the unread notices about the step before go (trigger
`quote_approval_notices_follow`), so nobody opens one a colleague has answered.
`apps/server/src/quoting/ApprovalNotices.ts`.

## Customer requests

When a customer asks for a quote or orders again from their status page
([departures.md](departures.md), "Customers get status links, not portal logons"), staff are told
("Customer request: Customer ZZACME · ZZ Boxes Ltd"), with what they asked for, opening the
request:

- **The account's rep**: whoever an admin linked to the customer's rep code.
- **The order desk**: everyone in Sales or Order desk who isn't linked to a rep code, and anyone an admin ticked
  **Order desk** for in their preferences (`staff_preferences.order_desk`), whatever their roles, as
  long as they may answer the request.

Only people who may accept that kind of request are told (`estimating.edit` for a quote,
`orders.edit` for an order). While that is nobody, managers and admins are. Once someone accepts
or declines it, the unread notices go. **Customer and quote requests** is their row in the settings.
`apps/server/src/portal-requests/RequestNotices.ts`.

## Asking for something only another role can do

No role is widened so that a colleague's step can be skipped; the person who reaches one asks for it
with a button (`askStaff`, the `AskStaff` component). `STAFF_ASKS` in `packages/domain/src/StaffAsk.ts`
lists what can be asked for, the permission that does it and what the button says: approve an item,
receive goods, issue board, credit a return, change a customer's terms.

- **Told.** Everyone active who holds the permission and may open the record, on the bell (kind
  `approval`), and on **Asked of you** at the top of their home page (`listStaffAsks`).
- **Once.** One request waits on a record at a time. Whoever opens the record sees who was asked,
  by whom and when.
- **Closed by the work.** Triggers on the records close it whichever screen the work is done on
  (`close_staff_asks`), and take back the unread notices. **Done** closes one that needs nothing.
- **Answered.** Whoever asked for an item's approval is told when it is approved.

`apps/server/src/asks/`, `apps/web/src/components/asks/`.

## Quote requests

What somebody asked us to price ([quoting.md](quoting.md), docs/departures.md, "Quote requests are
records") tells people without anybody watching it:

- **Waiting.** Whoever it is assigned to. While nobody has it, everyone in Quoting who can quote;
  while that is nobody, managers and admins. Handing it to somebody else takes back what nobody
  has read.
- **Due.** On the same morning run as the follow-ups, on the day the price is due (or the next
  working day), its estimator, or the Quoting staff. Each due date is reminded once
  (`quote_requests.reminded_due_on`); moving the request to another day reminds again.
- **Answered.** Whoever logged it hears that a colleague sent a quote for it, or closed it and why.
- **Priced, approved, refused.** They also hear when a quote for it is first priced ("Ana priced Quote ZZ1001 ·
  ZZ Boxes Ltd"), once, and what the approver said, as if they had written it (`ApprovalNotices`).
  Priced is news of the request (kind `request`), so submitting the quote doesn't take it back. The quote is under their **Mine**.

Never whoever did it, never a disabled account. The notices use the switches **Work given to
you**, **Follow-ups and prices due** and **Customer and quote requests**. Starting a quote takes the
unread ones back from the others. `apps/server/src/quote-requests/QuoteRequestNotices.ts`.

## Design requests

A design request (docs/departures.md, "Design requests are records") is a conversation with the
outside designer, so it tells people without anybody watching it:

- **New or changed.** Every active holder of the Outside designer role, with what is new.
- **Moved.** The designers, whoever sent it, and anyone who commented on it or watches it, with the
  note typed with the move. The note is a comment too, but sends no second notice.
- **Commented on.** The same people, as a reply ([Who is notified](#who-is-notified)).

Never whoever did it, never a disabled account. Only the latest news of a request stays unread. The
notices use the switch **Customer and quote requests**.
`apps/server/src/design-requests/DesignRequestNotices.ts`.

## Supplier quote requests

What we asked a supplier to price ([quoting.md](quoting.md)) tells whoever asked for it, and
the author of the quote it is for when that is somebody else:

- **The reply has come in**, when a colleague types it. Correcting a reply already entered is no
  news.
- **The reply is due**, on the morning run of the day it was asked for by (or the next working
  day), while the request is still waiting. Each day is reminded once
  (`supplier_requests.reminded_reply_by`); moving it to another day reminds again. A reply typed,
  or a request cancelled, needs no reminder.

Never whoever did it, never a disabled account, and only those who may open the request
(`purchasing.view`). They use the switches **Customer and quote requests** and **Follow-ups and
prices due**. `apps/server/src/purchasing/SupplierRequestNotices.ts`.

## Staff alerts

An admin tells everybody, or some people, something on **Setup › Staff alerts** (`/setup/alerts`,
`users.manage`): a message of up to 500 characters, from their own name or from **SYSTEM**, with
up to 4 pictures.

- **Who gets it.** By default everyone with a role whose account isn't disabled, whatever their
  roles, the sender too, so they see what everyone else sees. Someone outside the company, who
  holds only an outside role (Outside designer), gets none: it is company news.
- **Only some.** The admin can instead tick roles (all managers, the shop floor) and people. It
  then goes to whoever holds one of those roles, and to each person ticked whatever their roles;
  an outside designer too, once their role or they themselves are ticked. The sender gets it only
  when they are among them. One rule decides both what the screen lists under "Goes to" before
  sending and who the server sends to (`staffAlertRecipients`, `packages/domain/src/Notification.ts`);
  an alert nobody would get is refused.
- **Who got it** is kept (`staff_alert_recipients`), since read notifications are deleted in time.
  The list of alerts sent shows who each was for and, from **Read by**, every name with whether
  they have read it: unread while their notification is. Alerts sent before the names were kept
  list whoever still had the notification then.
- **Pictures** (JPEG, PNG or WebP) travel inside `sendStaffAlert`, as a proof of delivery does, so
  the screen shrinks a photo first (1,600 px on its longest side) and together they are capped at
  5 MB (`STAFF_ALERT_IMAGES_MAX_BYTES`). They are kept in file storage under `alerts/`
  (`staff_alert_images`; in the row where there is no bucket) and never deleted, as alerts aren't.
  The bell shows them under the message, read from `GET /files/alerts/<id>`
  (`apps/server/src/notifications/alertImageRoutes.ts`), which answers only the people the alert
  went to and admins; anyone else gets "Not found". The push shows the message alone.
- **From SYSTEM**, the notification has no actor, so nothing anybody gets says who sent it. The
  alert itself keeps that (`staff_alerts.sent_by`), and admins see it in the list of alerts sent.
- **It has no page.** The bell and the push show the whole message, its `path` is empty, and
  clicking it only marks it read; clicking the push brings RL One to the front where it was. The
  toast in an open RL One stays until it is closed, or the alert is read anywhere.
- **It can't be taken back**, so the screen asks first, naming everyone it goes to, and Claude
  can't send one ([mcp.md](mcp.md#left-to-the-screens)).

`apps/server/src/notifications/StaffAlerts.ts`. Tests roll back an alert to everyone: one that
was saved would reach the staff of every other test. A message for the machines' tablets alone is
a notice to the floor (`sendFloorNotice`).

## The bell

The bell at the top right shows how many notifications are unread and lists the latest 30,
newest first: who, what, the record ("Quote 1234 · ZZ Boxes Ltd") and the start of the comment, or what changed.
Clicking one marks it read and opens the record at the comment (`#comment-12`), opening the
comments and highlighting it. **Mark all read** clears the count.

A read notification leaves the bell 7 days after it was read (`READ_NOTIFICATION_DAYS`,
`packages/domain/src/Notification.ts`): `listNotifications` leaves it out, and the next time
that person marks anything read its row is deleted. Unread ones stay until they are read. The
comment or follow-up it was about is untouched. The installed app's icon
shows the count as a badge where the system allows it.

It needs nothing new to stay current: `notifications` is in the live change feed
([live-updates.md](live-updates.md)), so a mention reaches an open tab within a second or two,
and shows as a toast too.

## Push notifications

Below the list, **Notify me on this browser** (or device) turns on push notifications: the
browser asks for permission, subscribes with RL One's public key, and the backend keeps the
subscription (`push_subscriptions`). Each phone or computer is turned on separately, and a test
notification is sent at once. On an iPhone or iPad, Apple allows push only for an app added to
the Home Screen (Share, then Add to Home Screen), so the bell says that instead.

How a push goes out (`apps/server/src/notifications/`):

- **After the save, and nobody waits.** A call saves what it changed and its notifications, then
  answers; the pushes go out behind it (`afterCommit`, `apps/server/src/shared/`, on
  Cloudflare's `waitUntil`), together, at most 8 seconds each. A push that fails is logged and
  can't undo or hold up the save, and a save that is undone pushes nothing; a push service that says the subscription has gone
  (404 or 410) makes the backend forget it.
- **Only to push services.** A subscription must be at Google, Mozilla, Apple or Microsoft's
  push service (`PUSH_SERVICE_HOSTS`), so the backend posts nowhere else.
- **Encrypted and signed without a library** (`web-push.ts`, on Web Crypto, so it runs the same
  on the Worker and in Node tests): the message is encrypted for the browser (RFC 8291,
  `aes128gcm`) and the request is signed with RL One's VAPID key (RFC 8292).
- **No secret to set.** The VAPID key pair is made the first time a browser asks for it and
  kept in `push_vapid_keys`. Each stage's database has its own; a new database means browsers
  subscribe again, which they do by themselves when RL One is next opened.
- **What the device shows.** The service worker (`apps/web/public/sw.js`) shows the title
  ("Angela mentioned you on Order 1234 · ZZ Boxes"), the start of the comment and RL One's icon.
  Notifications about one record replace each other. Clicking one focuses an open RL One window
  and moves it to the comment, or opens one.

Each time a staff page opens in a browser with notifications on, it sends its subscription
again (`usePwa`), so a shared computer notifies whoever signed in last, and a subscription
made with an older key is replaced.

## Installing RL One

RL One is a Progressive Web App: `apps/web/public/manifest.webmanifest` (name, icons, standalone
window), the icons in `apps/web/public/icons/` (made from the brand mark in
`components/app/brand-mark.ts`) and the service worker. Chrome and Edge offer **Install** in the
address bar; Android offers **Add to Home screen**; on an iPhone, Share → **Add to Home Screen**.
The service worker keeps nothing but driver mode, which opens with no signal
([transport.md](transport.md), "Driver mode"): the rest of RL One always needs the network.

## Where the code is

| What | Where |
| --- | --- |
| Contract | `packages/domain/src/Comment.ts`, `Notification.ts` |
| Comments and who is told | `apps/server/src/comments/CommentRepo.ts` |
| Notifications, subscriptions, sending | `apps/server/src/notifications/` |
| Watching, and telling watchers of changes | `apps/server/src/watching/`; `packages/domain/src/Watch.ts` |
| Each person's settings | `apps/server/src/notifications/SettingsRepo.ts` |
| Delivery problems and ready pickups | `apps/server/src/transport/DeliveryFollowUps.ts` |
| Follow-ups given and due | `apps/server/src/notifications/TaskNotices.ts`; the morning run is a Cron Trigger in `apps/server/src/worker.ts` |
| Quote approvals | `apps/server/src/quoting/ApprovalNotices.ts`, on the same morning run |
| Customer requests | `apps/server/src/portal-requests/RequestNotices.ts` |
| Staff alerts | `apps/server/src/notifications/StaffAlerts.ts`, `alertImageRoutes.ts`, `apps/web/src/routes/_staff/setup/alerts.tsx` |
| Quote requests | `apps/server/src/quote-requests/QuoteRequestNotices.ts`, reminders on the same morning run |
| Design requests | `apps/server/src/design-requests/DesignRequestNotices.ts` |
| Supplier quote requests | `apps/server/src/purchasing/SupplierRequestNotices.ts`, reminders on the same morning run |
| Tables | `apps/server/migrations/20270111200000_comments_and_notifications.sql`, `20270112100000_follow_up_reminders.sql`, `20270114600000_watching_and_notification_settings.sql`, `20270116400000_order_following.sql`, `20270210033243_quote_approval_notices.sql`, `20270211014032_customer_merge_and_notices.sql`, `20270211080012_staff_alerts.sql`, `20270211125306_alert_audience_and_pictures.sql`, `20270212113648_quote_flow_gaps.sql`, `20270213035354_staff_asks.sql` |
| Comment thread, mention box, buttons | `apps/web/src/components/comments/` |
| Watch button, stars on lists, settings | `apps/web/src/components/watching/`, `components/app/notification-settings.tsx` |
| Bell, PWA start-up | `apps/web/src/components/app/notification-bell.tsx`, `use-pwa.ts` |
| Browser push | `apps/web/src/lib/push.ts`, `apps/web/public/sw.js` |
| Tests | `apps/server/test/notifications.test.ts`, `follow-up-reminders.test.ts`, `watching.test.ts`, `order-following.test.ts`, `quote-approvals.test.ts`, `portal-requests.test.ts`, `staff-alerts.test.ts`, `staff-asks.test.ts`, `quote-flow.test.ts`, `quote-decisions.test.ts`, `apps/e2e/tests/comments.spec.ts`, `watching.spec.ts`, `order-following.spec.ts`, `staff-alerts.spec.ts`, `role-hand-offs.spec.ts` |
