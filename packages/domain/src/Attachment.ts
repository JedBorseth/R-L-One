import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden, Unauthorized } from "./Auth.ts";
import { NotFound, RowId, ValidationFailed } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/**
 * Files attached to records (docs/attachments.md). The content is in object storage and travels
 * over plain HTTP (`attachmentUploadUrl`, `attachmentUrl`), streamed rather than inside an RPC.
 */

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
  /** In messages: "sales order 1234". */
  readonly label: string;
  /** To see and download its files. */
  readonly view: ReadonlyArray<Permission>;
  /** To upload, rename, note and delete its files (with `view`). */
  readonly edit: Permission;
  /** Does as well as `edit`, for a record two areas keep. */
  readonly orEdit?: Permission;
  /**
   * May only add files (with `view`), for someone without `edit`: the shop floor adds the photo of
   * a job's last-off.
   */
  readonly upload?: Permission;
}

/**
 * Files from customers (POs, letters, signed paperwork) can carry addresses, contacts and prices,
 * so those kinds also need `contacts.view`, which the shop floor does not hold. Artwork and
 * drawings on specs and jobs need only the area's `view`: operators read them at the machine. A
 * supplier's invoice shows what they charge, so its files need `costs.view`.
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
  // They add the delivery slip and the photos of any damage.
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
  // What we send the outside designer and the drawings they send back: nothing private.
  designRequest: {
    label: "design request",
    view: ["designs.view"],
    edit: "designs.edit",
    upload: "designs.draw",
  },
  // Quoting ask suppliers for prices too.
  supplierRequest: {
    label: "supplier request",
    view: ["purchasing.view"],
    edit: "purchasing.edit",
    orEdit: "estimating.edit",
  },
};

/** Whether someone holding `permissions` may see the files of `kind`. */
export const canViewAttachments = (
  kind: AttachmentKind,
  can: (permission: Permission) => boolean,
): boolean => ATTACHMENT_KIND_ACCESS[kind].view.every(can);

export const canEditAttachments = (
  kind: AttachmentKind,
  can: (permission: Permission) => boolean,
): boolean => {
  const { edit, orEdit } = ATTACHMENT_KIND_ACCESS[kind];
  return canViewAttachments(kind, can) && (can(edit) || (orEdit !== undefined && can(orEdit)));
};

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
 * For original quote files (Trello card 115): the docket, letter and CAD an imported quote, or the
 * item it became, was read from. They can show costs, margins, prices and the customer's address,
 * so they need more than an item's other files. Changing them needs `estimating.edit` as well.
 */
export const ORIGINAL_QUOTE_VIEW: ReadonlyArray<Permission> = [
  "estimating.view",
  "prices.view",
  "contacts.view",
];

export const canViewOriginalQuotes = (can: (permission: Permission) => boolean): boolean =>
  ORIGINAL_QUOTE_VIEW.every(can);

/** 90 MB: under the 100 MB a request to a Worker may carry (docs/attachments.md). */
export const ATTACHMENT_MAX_BYTES = 90 * 1024 * 1024;

export type AttachmentPreview = "pdf" | "image" | null;

export interface AttachmentFileType {
  readonly contentType: string;
  readonly preview: AttachmentPreview;
}

/**
 * By extension (lower case, without the dot). It decides the stored content type, because browsers
 * report none for artwork files. Only PDFs and common pictures are shown in place (`preview`), and
 * the server checks that those really are what their name says.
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
  // Artwork and dielines.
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
  zip: { contentType: "application/zip", preview: null },
};

/** For a file picker's `accept`. */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_FILE_TYPES)
  .map((e) => `.${e}`)
  .join(",");

/** By its extension; undefined when it is not accepted. */
export const attachmentFileType = (fileName: string): AttachmentFileType | undefined => {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName.trim());
  return match ? ATTACHMENT_FILE_TYPES[match[1]!.toLowerCase()] : undefined;
};

export const attachmentPreview = (contentType: string): AttachmentPreview =>
  Object.values(ATTACHMENT_FILE_TYPES).find((t) => t.contentType === contentType)?.preview ?? null;

const FileName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const Note = Schema.String.check(Schema.isMaxLength(500));

/**
 * The record a file belongs to, by the key its page address has. A die or plate is named by its row
 * id, as its number can be reused; so are a supplier invoice, whose number is the supplier's own,
 * and a CRM task.
 */
export const AttachmentRecord = {
  kind: AttachmentKind,
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
};

/** A die's CAD or a plate set's artwork (Trello card 114). Other files are neither. */
export const AttachmentDrawing = Schema.Literals(["cad", "artwork"]);
export type AttachmentDrawing = typeof AttachmentDrawing.Type;

/**
 * Among its record's drawings of the same kind (and, on a PO, for the same line). `current`: the
 * latest approved. `old`: approved before it, or added before it was approved.
 */
export const DrawingStatus = Schema.Literals(["current", "old", "not_approved"]);

/** The records whose files can be marked as CAD or artwork. */
export const DRAWING_KINDS: ReadonlyArray<AttachmentKind> = [
  "quote",
  "spec",
  "job",
  "purchaseOrder",
  "tooling",
  "supplierRequest",
  "designRequest",
];

/** As staff write it ("B", "3", "rev 2"). */
export const DrawingRevision = Schema.Trimmed.check(Schema.isMaxLength(20));

/** Without its content. */
export const Attachment = Schema.Struct({
  id: RowId,
  kind: AttachmentKind,
  key: Schema.String,
  fileName: Schema.String,
  contentType: Schema.String,
  sizeBytes: Schema.Int,
  note: Schema.String,
  /** Their name. */
  uploadedBy: Schema.NullOr(Schema.String),
  uploadedAt: Schema.Date,
  /** The last rename or note. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.Date),
  drawing: Schema.NullOr(AttachmentDrawing),
  revision: Schema.String,
  approvedAt: Schema.NullOr(Schema.Date),
  approvedBy: Schema.NullOr(Schema.String),
  drawingStatus: Schema.NullOr(DrawingStatus),
  /** On a tooling PO: the line it goes with; null for the whole PO. */
  poLineId: Schema.NullOr(RowId),
  /** "item ZZ0001", "PO 123"; null for a file uploaded here. */
  copiedFrom: Schema.NullOr(Schema.String),
  /**
   * An original quote file (`ORIGINAL_QUOTE_VIEW`): listed only to staff who may see them, and kept
   * apart from the item's artwork and drawings.
   */
  originalQuote: Schema.Boolean,
  /** Sent with a problem from the shop floor: not a drawing to run the job from. */
  problemPhoto: Schema.optionalKey(Schema.Boolean),
  /**
   * Where the bulk run copied it from (`04 Quotes/...` on the shared drive); null for one uploaded
   * by hand.
   */
  sourcePath: Schema.NullOr(Schema.String),
});
export type Attachment = typeof Attachment.Type;

/** The website forwards these paths to the backend with the signed-in user, as it does `/rpc`. */
export const ATTACHMENT_FILES_PATH = "/files/attachments";

/**
 * A POST of the raw bytes (no form encoding) to `attachmentUploadUrl`, with its `Content-Length`.
 * The answer is the saved `Attachment` as JSON, or an `AttachmentUploadError` as JSON with a 4xx
 * status.
 */
export const UploadAttachmentParams = Schema.Struct({
  ...AttachmentRecord,
  fileName: FileName,
  note: Schema.optionalKey(Note),
  drawing: Schema.optionalKey(AttachmentDrawing),
  revision: Schema.optionalKey(DrawingRevision),
  /** Approve the drawing as it is uploaded. */
  approved: Schema.optionalKey(Schema.Literal("1")),
  /** A tooling PO's file only: the id of its line, as digits. */
  poLineId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,9}$/))),
  /** `ORIGINAL_QUOTE_VIEW`. */
  originalQuote: Schema.optionalKey(Schema.Literal("true")),
});
export type UploadAttachmentParams = typeof UploadAttachmentParams.Type;

export const AttachmentUploadError = Schema.Union([
  NotFound,
  ValidationFailed,
  Forbidden,
  Unauthorized,
]);
export type AttachmentUploadError = typeof AttachmentUploadError.Type;

export const AttachmentJson = Schema.toCodecJson(Attachment);
export const AttachmentUploadErrorJson = Schema.toCodecJson(AttachmentUploadError);

export const attachmentUploadUrl = (params: UploadAttachmentParams): string => {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");
  return `${ATTACHMENT_FILES_PATH}?${query}`;
};

/**
 * With `download`, and for every type not opened in place, the browser saves the file under its
 * name.
 */
export const attachmentUrl = (id: number, options?: { readonly download?: boolean }): string =>
  `${ATTACHMENT_FILES_PATH}/${id}${options?.download ? "?download" : ""}`;

export const UpdateAttachmentPayload = Schema.Struct({
  id: RowId,
  /** Must keep the file's extension. */
  fileName: Schema.optionalKey(FileName),
  note: Schema.optionalKey(Note),
  /** Null: neither; the drawing loses its approval. */
  drawing: Schema.optionalKey(Schema.NullOr(AttachmentDrawing)),
  revision: Schema.optionalKey(DrawingRevision),
  /** Approve the drawing, or take the approval back. */
  approved: Schema.optionalKey(Schema.Boolean),
  /** A tooling PO's file only: the line it goes with, or null for the whole PO. */
  poLineId: Schema.optionalKey(Schema.NullOr(RowId)),
});
export type UpdateAttachmentPayload = typeof UpdateAttachmentPayload.Type;

/**
 * Every call is open to any signed-in member of staff in RPC_PERMISSIONS; the handlers then refuse
 * (`Forbidden`) anyone without the record kind's permissions (`ATTACHMENT_KIND_ACCESS`).
 */
export class AttachmentRpcs extends RpcGroup.make(
  Rpc.make("listAttachments", {
    payload: AttachmentRecord,
    success: Schema.Array(Attachment),
    error: Schema.Union([NotFound, Forbidden]),
  }),
  Rpc.make("updateAttachment", {
    payload: UpdateAttachmentPayload,
    success: Attachment,
    error: Schema.Union([NotFound, ValidationFailed, Forbidden]),
  }),
  /**
   * Puts files from other records on this one (Trello card 114): an item's CAD on the tooling PO
   * for it. The copies keep their drawing, revision and approval, and share the stored content. A
   * file already copied here is not copied twice. Needs to see the files copied and to change this
   * record's.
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
  Rpc.make("deleteAttachment", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, Forbidden]),
  }),
).middleware(Authentication) {}
