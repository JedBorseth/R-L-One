import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden, Unauthorized } from "./Auth.ts";
import { NotFound, RowId, ValidationFailed } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/**
 * Files attached to records (docs/attachments.md): artwork, drawings, customer POs, photos and
 * PDFs that staff upload against a customer, quote, spec, sales order, job, purchase order,
 * supplier, despatch, or die or printing plate. The file is kept in object storage, capped at `ATTACHMENT_MAX_BYTES`,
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
  /**
   * A permission that may only add files (with `view`), when someone without `edit` should:
   * the shop floor adds the photo of a job's last-off.
   */
  readonly upload?: Permission;
}

/**
 * Who may see and change the files of each kind of record: the area's `view` and `edit`.
 * A die's or plate's CAD drawings and proofs are the tooling register's (production).
 * Files from customers (POs, letters, signed paperwork) can carry addresses, contacts and
 * prices, so those on customers, quotes, sales orders and despatches also need
 * `contacts.view`, which the shop floor does not hold. Artwork and drawings on specs and jobs
 * need only the area's `view`: operators read them at the machine.
 */
export const ATTACHMENT_KIND_ACCESS: { readonly [Kind in AttachmentKind]: AttachmentKindAccess } = {
  customer: { label: "customer", view: ["sales.view", "contacts.view"], edit: "sales.edit" },
  quote: { label: "quote", view: ["estimating.view", "contacts.view"], edit: "estimating.edit" },
  spec: { label: "item", view: ["estimating.view"], edit: "estimating.edit" },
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
  tooling: { label: "die or plate", view: ["production.view"], edit: "production.edit" },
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
): boolean => canViewAttachments(kind, can) && can(ATTACHMENT_KIND_ACCESS[kind].edit);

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
 * Who may see an item's original quote files (Trello card 115): the docket, letter and CAD an
 * imported item was read from, copied from its folder in the old quotes on the shared drive.
 * The old spreadsheets can show costs, margins, selling prices and the customer's address, so
 * they need more than an item's other files (`estimating.view`, which the shop floor holds):
 * `prices.view` and `contacts.view` too. Changing them needs `estimating.edit` as well.
 */
export const ORIGINAL_QUOTE_VIEW: ReadonlyArray<Permission> = [
  "estimating.view",
  "prices.view",
  "contacts.view",
];

/** True when someone holding `permissions` may see items' original quote files. */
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
 * BOL number). A die or plate is named by its row id, as its number can be reused.
 */
export const AttachmentRecord = {
  kind: AttachmentKind,
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
};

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
  /**
   * One of an item's original quote files (`ORIGINAL_QUOTE_VIEW`): listed only to staff who
   * may see them, and kept apart from the item's artwork and drawings.
   */
  originalQuote: Schema.Boolean,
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
  /** "true" to keep it as one of an item's original quote files (`ORIGINAL_QUOTE_VIEW`). */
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
  /** Delete the file for good. */
  Rpc.make("deleteAttachment", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, Forbidden]),
  }),
).middleware(Authentication) {}
