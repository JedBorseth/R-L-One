/**
 * CAD and artwork revisions on files (Trello card 114; docs/attachments.md "Drawings"). A
 * record's drawings of one kind (and, on a tooling PO, for one line) are compared with each
 * other: the latest approved is current, those approved before it or added before it was
 * approved are old, and the rest wait to be approved.
 */

/** The columns that name a file's record: exactly one is set on each row. */
const RECORD_COLUMNS = [
  "customer_code",
  "quote_id",
  "spec_id",
  "order_no",
  "wo_no",
  "po_no",
  "supplier_code",
  "despatch_no",
  "tooling_id",
  "supplier_request_no",
  "design_request_id",
] as const;

/**
 * `o` is another drawing of the same kind on the same record as `a` (and for the same PO line).
 * One OR per record column, so each column's own index finds them.
 */
const siblings = (o: string, a: string) => `${o}.id <> ${a}.id AND ${o}.drawing = ${a}.drawing
  AND ${o}.po_line_id IS NOT DISTINCT FROM ${a}.po_line_id
  AND (${RECORD_COLUMNS.map((c) => `${o}.${c} = ${a}.${c}`).join(" OR ")})`;

/** The `DrawingStatus` of file `a`, or NULL when it is not a drawing. */
export const drawingStatusSql = (a: string) => `(CASE
  WHEN ${a}.drawing IS NULL THEN NULL
  WHEN ${a}.approved_at IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM attachments ds WHERE ${siblings("ds", a)}
      AND (ds.approved_at > ${a}.approved_at
           OR (ds.approved_at = ${a}.approved_at AND ds.id > ${a}.id))) THEN 'current'
  WHEN ${a}.approved_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM attachments ds WHERE ${siblings("ds", a)}
      AND ds.approved_at > ${a}.uploaded_at) THEN 'old'
  ELSE 'not_approved' END)`;

/** Where file `a` was copied from, as staff name it ("item ZZ0001", "PO 123"). */
export const copiedFromSql = (a: string) => `(SELECT CASE
    WHEN src.spec_id IS NOT NULL THEN 'item ' || (SELECT cs.item_no FROM specs cs WHERE cs.id = src.spec_id)
    WHEN src.quote_id IS NOT NULL THEN 'quote ' || (SELECT cq.quote_no::text FROM quotes cq WHERE cq.id = src.quote_id)
    WHEN src.po_no IS NOT NULL THEN 'PO ' || src.po_no
    WHEN src.tooling_id IS NOT NULL THEN (SELECT CASE ct.kind WHEN 'die' THEN 'die ' ELSE 'plates ' END || ct.number
                                          FROM tooling ct WHERE ct.id = src.tooling_id)
    WHEN src.wo_no IS NOT NULL THEN 'job ' || src.wo_no
    WHEN src.design_request_id IS NOT NULL THEN 'design request ' || src.design_request_id
    ELSE 'another record' END
  FROM attachments src WHERE src.id = ${a}.copied_from_id)`;

/** The drawing a tooling line of kind `kind` (`'die'` or `'plate'`) goes out with. */
export const drawingOfToolKind = (kind: string) =>
  `(CASE ${kind} WHEN 'die' THEN 'cad' ELSE 'artwork' END)`;

/**
 * The current, approved CAD or artwork of tooling PO line `l`, as a `PurchaseOrderLineDrawing`
 * JSON object: the latest approved for the line itself, else for the whole PO. NULL when none.
 */
export const lineDrawingSql = (l: string) => `(SELECT json_build_object(
    'attachmentId', f.id, 'drawing', f.drawing, 'fileName', f.file_name,
    'revision', f.revision, 'approvedAt', f.approved_at,
    'approvedBy', (SELECT fu.name FROM auth_user fu WHERE fu.id = f.approved_by))
  FROM attachments f
  WHERE f.po_no = ${l}.po_no AND f.drawing = ${drawingOfToolKind(`${l}.tooling_kind`)}
    AND f.approved_at IS NOT NULL AND (f.po_line_id = ${l}.id OR f.po_line_id IS NULL)
  ORDER BY (f.po_line_id IS NULL), f.approved_at DESC, f.id DESC
  LIMIT 1)`;

/**
 * Copies files onto another record, sharing their stored content: the rows `sourceWhere`
 * picks (on `a`) go to the record column `column` (of SQL type `type`) = `$1`, with
 * `po_line_id` = `$2`. A file already copied there, or copied from the same file, is skipped.
 * Returns the new rows' ids. Parameters: $1 the record's value, $2 the PO line id or NULL, then
 * `sourceWhere`'s own from $3.
 */
export const copyFilesSql = (column: string, type: "int" | "text", sourceWhere: string) => `
  INSERT INTO attachments (${column}, po_line_id, file_name, content_type, size_bytes, content,
                           storage_key, note, uploaded_by, uploaded_at, drawing, revision,
                           approved_at, approved_by, copied_from_id)
  SELECT $1::${type}, $2::int, a.file_name, a.content_type, a.size_bytes, a.content,
         a.storage_key, a.note, a.uploaded_by, a.uploaded_at, a.drawing, a.revision,
         a.approved_at, a.approved_by, a.id
  FROM attachments a
  WHERE (${sourceWhere})
    -- Original quote files stay on their item or quote: they can show costs and addresses.
    AND NOT a.original_quote
    AND a.${column} IS DISTINCT FROM $1::${type}
    AND NOT EXISTS (
      SELECT 1 FROM attachments d
      WHERE d.${column} = $1::${type}
        AND (d.copied_from_id = a.id OR d.id = a.copied_from_id
             OR d.copied_from_id = a.copied_from_id))
  ORDER BY a.uploaded_at, a.id
  RETURNING id`;
