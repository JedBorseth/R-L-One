# Files on records

Staff attach files to records: artwork, dielines and drawings, customer POs, letters, photos
and PDFs. Every customer, quote, item (spec), sales order, job, purchase order, supplier and
despatch (BOL) page has a **Files** panel. Staff can:

- **Upload** files with the Upload files button (several at once) or by dropping them on the
  panel.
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
| Quote | `estimating.view` + `contacts.view` | `estimating.edit` |
| Item (spec) | `estimating.view` | `estimating.edit` |
| Sales order | `orders.view` + `contacts.view` | `orders.edit` |
| Job | `production.view` | `production.edit` |
| Purchase order | `purchasing.view` | `purchasing.edit` |
| Supplier | `purchasing.view` | `purchasing.edit` |
| Despatch | `despatch.view` + `contacts.view` | `despatch.edit` |

A file from a customer can carry addresses, contacts and prices, and a file can't be blanked
the way a screen hides a field. So files on customers, quotes, orders and despatches also need
`contacts.view`, which the shop floor does not hold. Artwork and drawings on items and jobs
need only the area's `view`, because operators read them at the machine.

## Storage

Files are kept in Postgres, in one `attachments` table
(`apps/server/migrations/20270102300000_attachments.sql`). The proof of delivery is stored the
same way. Each row names exactly one record through its own foreign key (`customer_code`,
`quote_id`, `spec_id`, `order_no`, `wo_no`, `po_no`, `supplier_code`, `despatch_no`; a CHECK
allows one). A renamed customer or supplier code carries its files along, and a deleted
record takes its files with it. The content is a `bytea` column stored out of line
(`STORAGE EXTERNAL`) and not compressed again. Lists never read it: only opening or
downloading a file does (`getAttachment`).

The file travels inside the ordinary JSON RPC as base64, both ways. No extra route or binding
is needed, and `/rpc` checks the session as it does for every call.

**Limit: 10 MB per file** (`ATTACHMENT_MAX_BYTES`, and a CHECK on the table). A 10 MB file is
about 13.4 MB of JSON. That is far below the Workers request limit (100 MB). The bound that
matters is the backend worker's 128 MB of memory, which holds the request text, the decoded
bytes and the query parameter at once, and the file also passes through Hyperdrive. There is
no per-record or total quota.

**When to move to object storage.** If staff need bigger files (large print-ready PDFs, video),
or the database grows mostly from files, move the content to an R2 bucket. Keep the
`attachments` rows as they are, replace `content` with an object key, and stream uploads and
downloads through a route on the website worker. That adds a bucket to the stack
(`alchemy.run.ts`), so it is the owner's decision. It has not been made.

## Accepted files

The file name's extension decides the type (`ATTACHMENT_FILE_TYPES`), because browsers report
no type for most artwork files:

- PDF
- pictures: JPEG, PNG, GIF, WebP, HEIC, TIFF
- Word, Excel, PowerPoint, CSV, text, RTF
- saved emails: EML, MSG
- CAD and artwork: DXF, DWG, AI, EPS, PS, SVG
- ArtiosCAD (ARD) and CFF2 dielines
- ZIP

Anything else is refused, in the browser before it is sent and again on the server.

Only PDFs and JPEG, PNG, GIF and WebP pictures open in place. The server checks that those
really start like a PDF or that picture, so a renamed file can't be shown as something else.
Every other type, SVG included (an SVG can carry script), is only ever downloaded: the browser
gets it as `application/octet-stream` under its name. Files are not scanned for viruses.

## Live updates

`attachments` is in the live change feed ([live-updates.md](live-updates.md)). An upload,
rename or delete refreshes the Files panel on every screen showing that record. File content
is never fetched by a live refresh.
