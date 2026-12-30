# Files on records

Staff attach files to records: artwork, dielines and drawings, customer POs, letters, photos
and PDFs. Every customer, quote, item (spec), sales order, job, purchase order, supplier,
despatch (BOL), goods receipt, supplier invoice, customer return, collection trip, complaint, quote request and supplier quote request page has a
**Files** panel on the record's Documents tab ([ui.md](ui.md#record-pages)). Delivery trips, CRM
tasks and returns to suppliers have no page: theirs opens from the paperclip on the trip's card or
the row. Dies and printing plates have no
page: their Files panel opens from the paperclip in the Dies or Printing plates list, and an
item's Documents tab shows the panels of the die and plate it names (Trello card 85). Staff can:

- **Upload** files with the Upload files button (several at once) or by dropping them on the
  panel.
- **Take a photo** on a phone or tablet: the Take photo button opens the camera
  (`capture="environment"`), as for damaged goods on their receipt.
- **See** each file's name, size, who uploaded it and when, and its note.
- **Open** PDFs and pictures in place, and **download** any file.
- **Rename** a file or **add a note** to it. A rename must keep the file's type, so
  `dieline.pdf` can become `ZZ dieline rev B.pdf` but not `dieline.png`.
- **Delete** a file. RL One asks first, and the file is gone for good.

The signed proof of delivery keeps its own panel and table (`despatch_proofs`). A spec's
link documents (`spec_documents`, "remind on job sheet") work as before, beside its Files
panel: a link points at a copy kept elsewhere, and a file is the copy itself.

## Who can do what

The RPCs (`AttachmentRpcs`, `packages/domain/src/Attachment.ts`) are open to any signed-in
member of staff in `RPC_PERMISSIONS`. The store then refuses anyone without the record kind's
permissions (`ATTACHMENT_KIND_ACCESS`) with `Forbidden`. The panel is hidden from staff who
can't see the files, and its buttons from staff who can't change them.

| Record | See and download | Upload, rename, note, delete |
| --- | --- | --- |
| Customer | `sales.view` + `contacts.view` | `sales.edit` |
| Quote | `quotes.view` + `contacts.view` | `estimating.edit` |
| Item (spec) | `estimating.view` | `estimating.edit`; `tooling.edit` may also upload |
| Sales order | `orders.view` + `contacts.view` | `orders.edit` |
| Job | `production.view` | `production.edit`; `production.book` may also upload |
| Purchase order | `purchasing.view` | `purchasing.edit` |
| Supplier | `purchasing.view` | `purchasing.edit` |
| Despatch | `despatch.view` + `contacts.view` | `despatch.edit` |
| Die or plate | `tooling.view` | `tooling.edit` |
| Goods receipt, return to a supplier | `purchasing.view` | `purchasing.edit`; `goods.receive` may also upload |
| Design request | `designs.view` | `designs.edit`; `designs.draw` may also upload |
| Supplier quote request | `purchasing.view` | `purchasing.edit` or `estimating.edit` |
| Supplier invoice | `purchasing.view` + `costs.view` | `purchasing.edit`; `invoices.issue` may also upload |
| Customer return, trip | `despatch.view` + `contacts.view` | `despatch.edit` |
| CRM task | `sales.view` + `contacts.view` | `sales.edit` |
| Item's or quote's original quote files | `estimating.view` + `prices.view` + `contacts.view` | `estimating.edit` |

A file from a customer can carry addresses, contacts and prices, and a file can't be blanked
the way a screen hides a field. So files on customers, quotes, orders, despatches, customer
returns, trips and CRM tasks also need
`contacts.view`, which the shop floor does not hold. Artwork and drawings on items and jobs
need only the area's `view`, because operators read them at the machine. The shop floor
(`production.book`) may add a file to a job, but not rename, note or delete one, so the photo of
a job's last-off can be taken at the machine when its stock is booked ([departures.md](departures.md#close-out-checks)).
In the same way whoever keeps the dies and plates (`tooling.edit`) may add a file to an item, such
as its CAD, without being able to change the item or its other files. The outside designer
(`designs.draw`) adds drawings to a design request, and sees every file on it: they are the only
files that leave the company this way ([auth.md](auth.md#people-outside-the-company)).

## Original quote files

A quote imported from the old quotes ([quote-import.md](quote-import.md)) keeps copies of the
files it was read from, and so does the item it is converted to: the docket, the quote letter, a CAD, from its folder in `04 Quotes` on
the shared drive (Trello card 115). They are rows in `attachments` on the quote or item with
`original_quote` set, and `source_path` naming where the bulk run copied them from
(`pnpm import:quote-files`, [quote-import.md](quote-import.md#attaching-the-original-files)).
The AI conversion names the same path, so **Open original quote** on the AI notice opens the
file it was read from. Staff add a missing one by hand in the **Original quote** panel
on the Documents tab (`originalQuote=true` on the upload), which keeps them apart from the
artwork.

The old spreadsheets can show costs, margins, selling prices and the customer's address, so they
need more than the other files: `ORIGINAL_QUOTE_VIEW` (`estimating.view`, `prices.view` and
`contacts.view`; Sales / CSR, Order desk, Quoting, Accounts, Manager and Admin). Adding, renaming or
deleting one also needs `estimating.edit`; the shop floor's upload right never reaches them. For
anyone else, `listAttachments` and the Documents tab's count leave them out, and opening, renaming
or deleting one answers "not found". The shop floor's job screen never shows them, whoever is signed
in: a CAD in an old quote folder is not the item's current CAD.

## A quote's files on its item

Converting a quote copies its files to the item (`carryFiles` in `ConvertQuote.ts`), so the
artwork, the CAD and the customer's PO are there for the job. The quote keeps its own. Images,
drawings and CAD or artwork files are ordinary files of the item, which the job's screens show
too. Any other document (a PDF not marked as a drawing, an office file, an email, a zip) can show
prices or contacts, so on the item it is marked `original_quote` and has the rules above; the item
page lists those under **Quote documents**.

## A quote's files on its next version

A requote, and a duplicate for the same customer, start with copies of the quote's files, the
original quote's included, with their drawing, revision and approval (`copyQuoteFiles` in
`QuoteRepo.ts`): the item takes the files of the version it is made from. A duplicate for another
customer takes none, because the artwork and letters are the first customer's.

## Files for a supplier

A supplier quote request takes the drawings that go with it, uploaded or added from its quote's
files. The printed request and the copied text name them; staff attach them to their own email.
An original quote's files are never offered: they show costs and addresses.

## Storage

A file's content is kept in a private Cloudflare R2 bucket (`infra/files.ts`,
`rl-one-files` in production and `rl-one-files-staging` on staging), and its row in Postgres
keeps everything else. The proof of delivery is stored the same way. So are the pictures sent with
a staff alert, under `alerts/` ([notifications.md](notifications.md#staff-alerts)). R2 storage is cheap (about
$0.015 per GB a month, the first 10 GB free), downloads from it are free, and it keeps file
content out of the database, its backups and its restore history.

**Rows.** Files are listed in one `attachments` table
(`apps/server/migrations/20270102300000_attachments.sql`). Each row names exactly one record
through its own foreign key (`customer_code`, `quote_id`, `spec_id`, `order_no`, `wo_no`,
`po_no`, `supplier_code`, `despatch_no`, `tooling_id`, `purchase_invoice_id`, `grn_no`,
`supplier_return_id`, `customer_return_id`, `trip_no`, `crm_task_id`, `complaint_id`,
`quote_request_id`, `supplier_request_no`; a CHECK allows one). A die or plate is
keyed by its row id, not its number, because a retired tool frees its number for a new one. A renamed customer or supplier
code carries its files along, and a deleted record takes its files with it. `storage_key` names
the object in the bucket (`attachments/<uuid>`, `proofs/<uuid>`); a new upload always gets a
new key, so an object never changes once written. A file copied to another record (below) is a
new row naming the same object, with `copied_from_id` naming the row it came from.

**Files kept in the row.** Files saved before the bucket existed keep their content in the
row's `content` column, and still open. Where the server runs without a bucket, as the demo
seed does from Node, new files go in the row too, capped at the old 10 MB. A row has its file
one way or the other, never both (`attachments_one_copy`).

**Uploads and downloads** don't go through RPC, whose JSON would hold the whole file in memory.
The browser posts the file's bytes to `/files/attachments?kind=&key=&fileName=&note=`
(`attachmentUploadUrl`) and opens or downloads it from `/files/attachments/<id>`
(`attachmentUrl`). The website forwards both to the backend exactly as it forwards `/rpc`: it
checks the session and passes the user on (`apps/web/src/server/backend.ts`). The backend
streams the body into the bucket and back out (`apps/server/src/attachments/routes.ts`), so a
file is never held whole in a Worker's 128 MB of memory. Listing, renaming, notes and deleting
stay RPCs. The proof of delivery is at most 5 MB and still travels inside its RPCs.
Claude uses the same two routes, itself or through a 15-minute signed address for one file
(`/files/link/<token>`, [mcp.md](mcp.md#files)).

**Limit: 90 MB per file** (`ATTACHMENT_MAX_BYTES`, and a CHECK on the table). A request to a
Worker can carry at most 100 MB on Cloudflare's Free and Pro plans (200 MB on Business); the
Workers Paid plan doesn't change it. A bigger file would have to go straight to R2 from the
browser with a signed upload address, which RL One doesn't do. There is no per-record or total
quota.

**Deleting.** A file's object is not deleted with its row but 30 days later, so a database
restored to before the delete (Neon keeps 7 days of history) still finds every file it names.
Triggers on both tables queue an object in `file_purges` once no row names it any more,
whatever removed the last row: a delete, a cascade from its record, a replaced proof of
delivery. The purge skips an object a row names again. A receipt moved from the proof of delivery
to an earlier delivery record ([transport.md](transport.md#changing-a-delivery)) is still named, and
kept.
The backend works through up to 50 due objects after each upload and delete. An upload whose
row then fails to save deletes its object at once. A file uploaded in a transaction that is
later rolled back (a driver's receipt) can be left in the bucket unnamed; that is rare and
costs nothing to speak of.

**Links in emails.** A file too big to attach to an email is opened by a link for 30 days
([email.md](email.md), "Too big to attach"). A PO's own file is linked where it is (`email_links`
names its object, so deleting the attachment meanwhile still leaves it for those 30 days); a PDF
made for the email is stored under `emailed/` and queued in `file_purges` for the day the link ends.

**Stages.** Each stage has its own bucket. A pull request's preview copies staging's database
but not its bucket, so files uploaded on staging don't open there; its own uploads do. The
preview bucket is emptied and deleted with the preview. `alchemy dev` and the browser tests use
a bucket that Alchemy emulates on the machine.

## History

Adding, renaming, noting, approving or deleting a file shows in its record's History, for those
who may see the file ([change-history.md](change-history.md#files-and-comments)).

## Accepted files

The file name's extension decides the type (`ATTACHMENT_FILE_TYPES`), because browsers report
no type for most artwork files:

- PDF
- pictures: JPEG, PNG, GIF, WebP, HEIC, TIFF
- Word, Excel, PowerPoint, CSV, text, RTF
- saved emails: EML, MSG
- CAD and artwork: DXF, DWG, AI, EPS, PS, SVG
- ArtiosCAD (ARD, ACD, A3D) and CFF2 dielines
- ZIP

Anything else is refused, in the browser before it is sent and again on the server.

Only PDFs and JPEG, PNG, GIF and WebP pictures open in place. The server checks that those
really start like a PDF or that picture, so a renamed file can't be shown as something else.
Every other type, SVG included (an SVG can carry script), is only ever downloaded: the browser
gets it as `application/octet-stream` under its name. Files are not scanned for viruses.

## Drawings

A die's CAD or a plate set's artwork (Trello card 114). On an item, quote, job, purchase order
or die or plate (`DRAWING_KINDS`), a file can be marked `drawing` = `cad` or `artwork`, with a
`revision`, and approved (`approved_at`, `approved_by`). Among a record's drawings of one kind
(and, on a PO, for one `po_line_id`), the latest approved is **current**; one approved before
it, or uploaded before it was approved, is **old**; the rest are **not approved**
(`drawingStatus`, worked out in SQL by `drawingSql.ts`). A DXF, DWG, ArtiosCAD or CFF2 file
uploaded to one of those records is marked a CAD, not approved. Staff mark, revise and approve
with `updateAttachment`, needing the record's edit permission.

**Copies.** `copyAttachments` puts files from records the user may see on one they may change,
keeping drawing, revision and approval; a file already copied there is skipped. Receiving a
tooling PO line copies the PO's files for that line (and for the whole PO) onto the die or plate
it received. A copy shows where it came from (`copiedFrom`).

**Sending.** A tooling PO line's current drawing (`PurchaseOrderLineTooling.drawing`) is the
latest approved for the line, else for the whole PO. Marking the PO sent keeps the files that
went, all but old ones, with their revisions (`purchase_order_sends.files`).

## Live updates

`attachments` is in the live change feed ([live-updates.md](live-updates.md)). An upload,
rename or delete refreshes the Files panel, and the count on the Documents tab
(`countRecordTabs`), on every screen showing that record. File content
is never fetched by a live refresh.
