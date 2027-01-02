import {
  inchesText,
  NO_PIECES_TEXT,
  partitionCutText,
  partitionSheetsFor,
  partitionWorking,
  type SpecDetail,
  type SpecPartition,
} from "@rl-one/domain";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatInteger } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";

const PartitionEntryDialog = openedLater(() =>
  import("./partition-entry-dialog").then((m) => m.PartitionEntryDialog),
);

const size = (w: number, l: number) => `${inchesText(w)} × ${inchesText(l)}″`;

/**
 * A partition's pieces and the sheets they are cut from (Trello card 121): the partition is one
 * item with one price, and its long and short pieces are tracked underneath. Shown on the item
 * page; the job sheet lists the same with the job's sheets. The pieces come from the quote, or are
 * typed here for an item brought over without them. One cut from a single slotted sheet can be
 * put right here; requote the item to change how it is cut otherwise.
 */
export function SpecPartitionPieces({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const p = spec.partitionPieces;
  const missing = spec.gaps.includes("pieces");
  if (!p && !missing) return null;
  const editable =
    canEdit && (p === null || (p.together && p.method === "slotted" && p.sheets.length === 1));
  const quantity = spec.qtyBreaks[0]?.quantity ?? 0;
  return (
    <Panel
      title="Partition pieces"
      {...(p ? { description: `${p.cells} · ${partitionCutText(p)}` } : {})}
      action={
        editable && (
          <Button variant={p ? "outline" : "default"} size="sm" onClick={() => setOpen(true)}>
            {p ? "Edit pieces" : "Put the pieces on file"}
          </Button>
        )
      }
    >
      {p ? (
        <PartitionPiecesTable partition={p} quantity={quantity} />
      ) : (
        <p className="text-warning-ink text-sm">
          {NO_PIECES_TEXT}. Until it has them, its job sheet can't show what to cut and the sheets a
          job needs can't be worked out.
        </p>
      )}
      <PartitionEntryDialog spec={spec} open={open} onOpenChange={setOpen} />
    </Panel>
  );
}

/** The pieces, then the sheets with what `quantity` partitions take of each. */
export function PartitionPiecesTable({
  partition: p,
  quantity,
}: {
  readonly partition: SpecPartition;
  readonly quantity: number;
}) {
  const sheets = partitionSheetsFor(p, quantity);
  return (
    <div className="space-y-3" data-testid="partition-pieces">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Piece</TableHead>
            <TableHead className="text-right">Per partition</TableHead>
            <TableHead>Size (H × L)</TableHead>
            <TableHead className="text-right">Slots</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {p.pieces.map((x) => (
            <TableRow key={x.key}>
              <TableCell>{x.label}</TableCell>
              <TableCell className="text-right tabular">{formatInteger(x.perUnit)}</TableCell>
              <TableCell className="tabular">{size(x.heightIn, x.lengthIn)}</TableCell>
              <TableCell className="text-right tabular">{formatInteger(x.slots)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {quantity > 0 && <PartitionWorking partition={p} quantity={quantity} />}
      {sheets.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cut from</TableHead>
              <TableHead>Supply</TableHead>
              <TableHead>Sheet (W × L)</TableHead>
              <TableHead className="text-right">Up</TableHead>
              {p.method === "diecut" && <TableHead>Die (W × L)</TableHead>}
              {quantity > 0 && (
                <TableHead className="text-right">Sheets for {formatInteger(quantity)}</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sheets.map(({ sheet, sheets: n }) => (
              <TableRow key={sheet.key}>
                <TableCell>{sheet.label}</TableCell>
                <TableCell>
                  {sheet.rollWidthIn !== null
                    ? `Off a ${inchesText(sheet.rollWidthIn)}″ roll`
                    : sheet.stock
                      ? "Stock sheet, plus spoilage"
                      : "Ordered to size"}
                </TableCell>
                <TableCell className="tabular">{size(sheet.widthIn, sheet.lengthIn)}</TableCell>
                <TableCell className="text-right tabular">
                  {formatInteger(sheet.up)}
                  {sheet.key === "set" ? " partitions" : ""}
                </TableCell>
                {p.method === "diecut" && (
                  <TableCell className="tabular">
                    {sheet.dieWidthIn !== null && sheet.dieLengthIn !== null
                      ? size(sheet.dieWidthIn, sheet.dieLengthIn)
                      : "—"}
                  </TableCell>
                )}
                {quantity > 0 && (
                  <TableCell className="text-right tabular">{formatInteger(n)}</TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

/** How the sheets are counted, for whoever cuts them to check: one line a sheet. */
export function PartitionWorking({
  partition,
  quantity,
}: {
  readonly partition: SpecPartition;
  readonly quantity: number;
}) {
  return (
    <ul className="grid gap-0.5 text-sm tabular" data-testid="partition-working">
      {partitionWorking(partition, quantity).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
