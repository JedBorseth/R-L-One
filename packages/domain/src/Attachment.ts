import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden, Unauthorized } from "./Auth.ts";
import { NotFound, RowId, ValidationFailed } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/**
 * Files attached to records (docs/attachments.md): artwork, drawings, customer POs, photos and
 * PDFs that staff upload against a customer, quote, spec, sales order, job, purchase order,
 * supplier, despatch, die or printing plate, supplier invoice, goods receipt, return, trip, CRM
 * task, complaint, quote request or supplier request. The file is kept in object storage, capped at `ATTACHMENT_MAX_BYTES`,
 * and must be one of `ATTACHMENT_FILE_TYPES`. Its content travels over plain HTTP
 * (`attachmentUploadUrl`, `attachmentUrl`), streamed rather than inside an RPC.
 */

/** The kinds of record a file can be attached to. */
export const ATTACHMENT_KINDS = [
  "customer",
  "quote",
  "spec",
  "salesOrder",
  "job",
  "purchaseOrder",
  "supplier",
  "despatch",
  "tooling",
  "complaint",
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "trip",
  "crmTask",
  "quoteRequest",
  "designRequest",
  "supplierRequest",
] as const;

export const AttachmentKind = Schema.Literals(ATTACHMENT_KINDS);
export type AttachmentKind = typeof AttachmentKind.Type;

export interface AttachmentKindAccess {
  /** How a record of this kind is named in messages ("sales order 1234"). */
  readonly label: string;
  /** Every permission needed to see and download its files. */
  readonly view: ReadonlyArray<Permission>;
  /** The permission needed to upload, rename, note and delete its files (with `view`). */
  readonly edit: Permission;
  /** Another permission that does as well as `edit`, for a record two areas keep. */
  readonly orEdit?: Permission;
  /**
   * A permission that may only add files (with `view`), when someone without `edit` should:
   * the shop floor adds the photo of a job's last-off, and whoever keeps dies and plates
   * (`tooling.edit`) adds an item's CAD and drawings, and the outside designer adds theirs.
   */
  readonly upload?: Permission;
}

/**
 * Who may see and change the files of each kind of record: the area's `view` and `edit`.
 * A die's or plate's CAD drawings and proofs are the tooling register's (`tooling.view`,
 * `tooling.edit`).
 * Files from customers (POs, letters, signed paperwork) can carry addresses, contacts and
 * prices, so those on customers, quotes, sales orders, despatches, complaints and quote requests also need
 * `contacts.view`, which the shop floor does not hold. Artwork and drawings on specs and jobs
 * need only the area's `view`: operators read them at the machine. A supplier's invoice shows
 * what they charge, so its files need `costs.view`; whoever posts invoices may add the scan.
 */
export const ATTACHMENT_KIND_ACCESS: { readonly [Kind in AttachmentKind]: AttachmentKindAccess } = {
  customer: { label: "customer", view: ["sales.view", "contacts.view"], edit: "sales.edit" },
  quote: { label: "quote", view: ["quotes.view", "contacts.view"], edit: "estimating.edit" },
  spec: {
    label: "item",
    view: ["estimating.view"],
    edit: "estimating.edit",
    upload: "tooling.edit",
  },
  salesOrder: { label: "sales order", view: ["orders.view", "contacts.view"], edit: "orders.edit" },
  job: {
    label: "job",
    view: ["production.view"],
    edit: "production.edit",
    upload: "production.book",
  },
  purchaseOrder: { label: "purchase order", view: ["purchasing.view"], edit: "purchasing.edit" },
  supplier: { label: "supplier", view: ["purchasing.view"], edit: "purchasing.edit" },
  despatch: { label: "BOL", view: ["despatch.view", "contacts.view"], edit: "despatch.edit" },
  tooling: { label: "die or plate", view: ["tooling.view"], edit: "tooling.edit" },
  complaint: { label: "complaint", view: ["orders.view", "contacts.view"], edit: "orders.edit" },
  supplierInvoice: {
    label: "supplier invoice",
    view: ["purchasing.view", "costs.view"],
    edit: "purchasing.edit",
    upload: "invoices.issue",
  },
  // Whoever receives the goods adds the delivery slip and the photos of any damage.
  goodsReceipt: {
    label: "goods received note",
    view: ["purchasing.view"],
    edit: "purchasing.edit",
    upload: "goods.receive",
  },
  supplierReturn: {
    label: "return to supplier",
    view: ["purchasing.view"],
    edit: "purchasing.edit",
    upload: "goods.receive",
  },
  customerReturn: {
    label: "return",
    view: ["despatch.view", "contacts.view"],
    edit: "despatch.edit",
  },
  trip: { label: "trip", view: ["despatch.view", "contacts.view"], edit: "despatch.edit" },
  crmTask: { label: "CRM task", view: ["sales.view", "contacts.view"], edit: "sales.edit" },
  quoteRequest: {
    label: "quote request",
    view: ["sales.view", "contacts.view"],
    edit: "estimating.edit",
  },
  // What we send the outside designer and the drawings they send back, so nothing private.
  designRequest: {
    label: "design request",
    view: ["designs.view"],
    edit: "designs.edit",
    upload: "designs.draw",
  },
  // Quoting ask suppliers for prices as well as Purchasing.
  supplierRequest: {
    label: "supplier request",
    view: ["purchasing.view"],
    edit: "purchasing.edit",
    orEdit: "estimating.edit",
  },
};

/** True when someone holding `permissions` may see the files of `kind`. */
export const canViewAttachments = (
  kind: AttachmentKind,
  can: (permission: Permission) => boolean,
): boolean => ATTACHMENT_KIND_ACCESS[kind].view.every(can);

/** True when someone holding `permissions` may upload and change the files of `kind`. */
export const canEditAttachments = (
  kind: AttachmentKind,
  can: (permission: Permission) => boolean,
): boolean => {
  const { edit, orEdit } = ATTACHMENT_KIND_ACCESS[kind];
  return canViewAttachments(kind, can) && (can(edit) || (orEdit !== undefined && can(orEdit)));
};

/** True when someone holding `permissions` may add files to a record of `kind`. */
export const canUploadAttachments = (
  kind: AttachmentKind,
  can: (permission: Permission) => boolean,
): boolean => {
  const { upload } = ATTACHMENT_KIND_ACCESS[kind];
  return (
    canEditAttachments(kind, can) ||
    (upload !== undefined && canViewAttachments(kind, can) && can(upload))
  );
};

/**
 * Who may see original quote files (Trello card 115): the docket, letter and CAD an imported
 * quote, or the item it became, was read from, copied from its folder in the old quotes on the
 * shared drive. The old spreadsheets can show costs, margins, selling prices and the customer's address, so
 * they need more than an item's other files (`estimating.view`, which the shop floor holds):
 * `prices.view` and `contacts.view` too. Changing them needs `estimating.edit` as well.
 */
export const ORIGINAL_QUOTE_VIEW: ReadonlyArray<Permission> = [
  "estimating.view",
  "prices.view",
  "contacts.view",
];

/** True when someone holding `permissions` may see original quote files. */
export const canViewOriginalQuotes = (can: (permission: Permission) => boolean): boolean =>
  ORIGINAL_QUOTE_VIEW.every(can);

/**
 * The largest file, in bytes (90 MB): under the 100 MB a request to a Worker may carry
 * (docs/attachments.md).
 */
export const ATTACHMENT_MAX_BYTES = 90 * 1024 * 1024;

/** How the browser may show a file in place: a PDF, a picture, or not at all (download it). */
export type AttachmentPreview = "pdf" | "image" | null;

export interface AttachmentFileType {
  readonly contentType: string;
  readonly preview: AttachmentPreview;
}

/**
 * The files RL One accepts, by extension (lower case, without the dot). The extension decides
 * the stored content type, because browsers report none for artwork files (DXF, AI, EPS,
 * ArtiosCAD). Only PDFs and common pictures are shown in place, and the server checks that
 * those really are what their name says; everything else is only ever downloaded.
 */
export const ATTACHMENT_FILE_TYPES: { readonly [extension: string]: AttachmentFileType } = {
  pdf: { contentType: "application/pdf", preview: "pdf" },
  jpg: { contentType: "image/jpeg", preview: "image" },
  jpeg: { contentType: "image/jpeg", preview: "image" },
  png: { contentType: "image/png", preview: "image" },
  gif: { contentType: "image/gif", preview: "image" },
  webp: { contentType: "image/webp", preview: "image" },
  heic: { contentType: "image/heic", preview: null },
  tif: { contentType: "image/tiff", preview: null },
  tiff: { contentType: "image/tiff", preview: null },
  // Office files and email.
  doc: { contentType: "application/msword", preview: null },
  docx: {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    preview: null,
  },
  xls: { contentType: "application/vnd.ms-excel", preview: null },
  xlsx: {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    preview: null,
  },
  ppt: { contentType: "application/vnd.ms-powerpoint", preview: null },
  pptx: {
    contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    preview: null,
  },
  csv: { contentType: "text/csv", preview: null },
  txt: { contentType: "text/plain", preview: null },
  rtf: { contentType: "application/rtf", preview: null },
  eml: { contentType: "message/rfc822", preview: null },
  msg: { contentType: "application/vnd.ms-outlook", preview: null },
  // Artwork and dielines: CAD drawings, Illustrator, PostScript, SVG, ArtiosCAD and CFF2.
  dxf: { contentType: "image/vnd.dxf", preview: null },
  dwg: { contentType: "image/vnd.dwg", preview: null },
  ai: { contentType: "application/illustrator", preview: null },
  eps: { contentType: "application/postscript", preview: null },
  ps: { contentType: "application/postscript", preview: null },
  svg: { contentType: "image/svg+xml", preview: null },
  ard: { contentType: "application/vnd.artioscad", preview: null },
  acd: { contentType: "application/vnd.artioscad.canvas", preview: null },
  a3d: { contentType: "application/vnd.artioscad.3d", preview: null },
  cf2: { contentType: "application/vnd.cff2", preview: null },
  // A bundle of artwork.
  zip: { contentType: "application/zip", preview: null },
};

/** The extensions accepted, for a file picker's `accept` (".pdf,.jpg,…"). */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_FILE_TYPES)
  .map((e) => `.${e}`)
  .join(",");

/** The type of a file named `fileName`, from its extension; undefined when it is not accepted. */
export const attachmentFileType = (fileName: string): AttachmentFileType | undefined => {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName.trim());
  return match ? ATTACHMENT_FILE_TYPES[match[1]!.toLowerCase()] : undefined;
};

/** How a stored file of `contentType` can be shown in place. */
export const attachmentPreview = (contentType: string): AttachmentPreview =>
  Object.values(ATTACHMENT_FILE_TYPES).find((t) => t.contentType === contentType)?.preview ?? null;

const FileName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Note = Schema.String.check(Schema.isMaxLength(500));

/**
 * The record a file belongs to: its kind and the key staff know it by, as the record's page
 * address has it (a customer or supplier code, an item number, or a quote, order, job, PO or
 * BOL number). A die or plate is named by its row id, as its number can be reused; so are a
 * supplier invoice, whose number is the supplier's own, and a CRM task.
 */
export const AttachmentRecord = {
  kind: AttachmentKind,
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
};

/**
 * What a drawing file is (Trello card 114): a die's CAD or a plate set's artwork. Other files
 * (photos, letters, quotes from the maker) are neither.
 */
export const AttachmentDrawing = Schema.Literals(["cad", "artwork"]);
export type AttachmentDrawing = typeof AttachmentDrawing.Type;

/**
 * Where a drawing stands among its record's drawings of the same kind (and, on a PO, for the
 * same line): `current` is the latest approved; `old` was approved before it, or added before
 * it was approved; `not_approved` waits for someone to approve it.
 */
export const DrawingStatus = Schema.Literals(["current", "old", "not_approved"]);
export type DrawingStatus = typeof DrawingStatus.Type;

/**
 * The records whose files can be marked as CAD or artwork: where a die's or plate's drawings
 * are made, approved, sent and kept.
 */
export const DRAWING_KINDS: ReadonlyArray<AttachmentKind> = [
  "quote",
  "spec",
  "job",
  "purchaseOrder",
  "tooling",
  "supplierRequest",
  "designRequest",
];

/** A drawing's revision as staff write it ("B", "3", "rev 2"): at most 20 characters. */
export const DrawingRevision = Schema.Trimmed.check(Schema.isMaxLength(20));

/** A file on a record, without its content. */
export const Attachment = Schema.Struct({
  id: RowId,
  kind: AttachmentKind,
  key: Schema.String,
  fileName: Schema.String,
  contentType: Schema.String,
  sizeBytes: Schema.Int,
  note: Schema.String,
  /** The name of the member of staff who uploaded it. */
  uploadedBy: Schema.NullOr(Schema.String),
  uploadedAt: Schema.Date,
  /** The last rename or note, and who made it; null when never changed. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.Date),
  /** A die's CAD or a plate set's artwork; null for any other file. */
  drawing: Schema.NullOr(AttachmentDrawing),
  /** The drawing's revision; "" when none is given. */
  revision: Schema.String,
  /** When the drawing was approved, and who by; null until it is. */
  approvedAt: Schema.NullOr(Schema.Date),
  approvedBy: Schema.NullOr(Schema.String),
  /** Null for a file that is not a drawing. */
  drawingStatus: Schema.NullOr(DrawingStatus),
  /** Files on a tooling PO: the line it goes with; null for the whole PO. */
  poLineId: Schema.NullOr(RowId),
  /** The record it was copied from ("item ZZ0001", "PO 123"); null for a file uploaded here. */
  copiedFrom: Schema.NullOr(Schema.String),
  /**
   * One of a quote's or item's original quote files (`ORIGINAL_QUOTE_VIEW`): listed only to staff who
   * may see them, and kept apart from the item's artwork and drawings.
   */
  originalQuote: Schema.Boolean,
  /** A photo sent with a problem from the shop floor: not a drawing to run the job from. */
  problemPhoto: Schema.optionalKey(Schema.Boolean),
  /**
   * Where the bulk run copied it from (`04 Quotes/...` on the shared drive); null for a file
   * uploaded by hand. The item's AI conversion names the same path for its source file.
   */
  sourcePath: Schema.NullOr(Schema.String),
});
export type Attachment = typeof Attachment.Type;

/**
 * Where a file's content is read and written. The website forwards these paths to the
 * backend with the signed-in user, as it does `/rpc`.
 */
export const ATTACHMENT_FILES_PATH = "/files/attachments";

/**
 * Uploading a file: a POST of the raw bytes (no form encoding) to `attachmentUploadUrl`, with
 * its `Content-Length`. The answer is the saved `Attachment` as JSON, or an
 * `AttachmentUploadError` as JSON with a 4xx status.
 */
export const UploadAttachmentParams = Schema.Struct({
  ...AttachmentRecord,
  /** Its extension must be one of `ATTACHMENT_FILE_TYPES`; it decides the content type. */
  fileName: FileName,
  note: Schema.optionalKey(Note),
  /** Upload it as a die's CAD or a plate set's artwork. */
  drawing: Schema.optionalKey(AttachmentDrawing),
  revision: Schema.optionalKey(DrawingRevision),
  /** "1": approve the drawing as it is uploaded. */
  approved: Schema.optionalKey(Schema.Literal("1")),
  /** A tooling PO's file only: the id of the line it goes with, as digits. */
  poLineId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,9}$/))),
  /** "true" to keep it as one of a quote's or item's original quote files (`ORIGINAL_QUOTE_VIEW`). */
  originalQuote: Schema.optionalKey(Schema.Literal("true")),
});
export type UploadAttachmentParams = typeof UploadAttachmentParams.Type;

/** Why an upload was refused. */
export const AttachmentUploadError = Schema.Union([
  NotFound,
  ValidationFailed,
  Forbidden,
  Unauthorized,
]);
export type AttachmentUploadError = typeof AttachmentUploadError.Type;

/** An `Attachment` and an `AttachmentUploadError` as JSON, for the file routes' answers. */
export const AttachmentJson = Schema.toCodecJson(Attachment);
export const AttachmentUploadErrorJson = Schema.toCodecJson(AttachmentUploadError);

/** The address to POST a new file's bytes to. */
export const attachmentUploadUrl = (params: UploadAttachmentParams): string => {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");
  return `${ATTACHMENT_FILES_PATH}?${query}`;
};

/**
 * The address of file `id`'s content. PDFs and pictures that open in place are served as
 * themselves; with `download`, and for every other type, the browser saves the file under its
 * name.
 */
export const attachmentUrl = (id: number, options?: { readonly download?: boolean }): string =>
  `${ATTACHMENT_FILES_PATH}/${id}${options?.download ? "?download" : ""}`;

export const UpdateAttachmentPayload = Schema.Struct({
  id: RowId,
  /** A new name; it must keep the file's extension. */
  fileName: Schema.optionalKey(FileName),
  note: Schema.optionalKey(Note),
  /** Mark it as a CAD or artwork, or (null) as neither; a drawing no more loses its approval. */
  drawing: Schema.optionalKey(Schema.NullOr(AttachmentDrawing)),
  revision: Schema.optionalKey(DrawingRevision),
  /** Approve the drawing (who and when are recorded), or take the approval back. */
  approved: Schema.optionalKey(Schema.Boolean),
  /** A tooling PO's file only: the line it goes with, or null for the whole PO. */
  poLineId: Schema.optionalKey(Schema.NullOr(RowId)),
});
export type UpdateAttachmentPayload = typeof UpdateAttachmentPayload.Type;

/**
 * Files on records; uploads and downloads go over `ATTACHMENT_FILES_PATH`. Every call is open to any signed-in member of staff in RPC_PERMISSIONS;
 * the handlers then refuse (`Forbidden`) anyone without the record kind's permissions
 * (`ATTACHMENT_KIND_ACCESS`).
 */
export class AttachmentRpcs extends RpcGroup.make(
  /** The record's files, newest first. */
  Rpc.make("listAttachments", {
    payload: AttachmentRecord,
    success: Schema.Array(Attachment),
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /** Rename the file or change its note. */
  Rpc.make("updateAttachment", {
    payload: UpdateAttachmentPayload,
    success: Attachment,
    error: Schema.Union([NotFound, ValidationFailed, Forbidden]),
  }),
  /**
   * Puts files from other records on this one without uploading them again (Trello card 114):
   * an item's or quote's CAD on the tooling PO for it. The copies keep their drawing,
   * revision and approval, and share the stored content. A file already copied here is not
   * copied twice. Needs to see the files copied and to change this record's.
   */
  Rpc.make("copyAttachments", {
    payload: {
      ...AttachmentRecord,
      ids: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
      /** A tooling PO only: the line the files go with. */
      poLineId: Schema.optionalKey(RowId),
    },
    success: Schema.Array(Attachment),
    error: Schema.Union([NotFound, ValidationFailed, Forbidden]),
  }),
  /** Delete the file for good. */
  Rpc.make("deleteAttachment", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, Forbidden]),
  }),
).middleware(Authentication) {}
