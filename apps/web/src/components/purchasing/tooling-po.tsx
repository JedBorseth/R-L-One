import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Attachment, PurchaseOrder, PurchaseOrderLine } from "@rl-one/domain";
import { canEditAttachments, canViewAttachments, HOME_CURRENCY } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CopyPlusIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DrawingBadge, drawingLabel } from "@/components/app/drawing-badge";
import { Panel } from "@/components/app/page";
import { type PoLineChoice, RecordFiles } from "@/components/app/record-files";
import { condensedTable } from "@/components/data-table/condensed";
import { SpecLink } from "@/components/links";
import { SectionHeading } from "@/components/print/print-page";
import { CutShort } from "@/components/purchasing/cells";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoney } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { cn } from "@/lib/utils";
import { attachmentsKey, attachmentsQuery, copyAttachmentsMutation } from "@/rpc/attachments";

/**
 * Tooling POs (Trello card 69): steel dies and print plates bought on their own PO, tied to the
 * register, the items and the job. What each line buys, the files that go to the maker with it,
 * and what it costs next to what the customer is charged.
 */

/** The die or plates a tooling line buys, linked to the register; a new one's number to come. */
export function ToolCell({ line }: { readonly line: PurchaseOrderLine }) {
  const t = line.tooling;
  if (!t) return "—";
  return t.toolingId !== null ? (
    <Link
      to={t.kind === "die" ? "/tooling/dies" : "/tooling/plates"}
      search={{ q: t.number }}
      className="text-primary underline-offset-4 hover:underline"
      data-whole=""
    >
      {t.kind === "die" ? "Die" : "Plates"} {t.number}
    </Link>
  ) : (
    <span data-whole="">
      New {t.kind === "die" ? "die" : "plates"}
      {t.number ? ` ${t.number}` : ", number to come"}
    </span>
  );
}

/** The items a tooling line's die or plates are for. */
export function ToolItems({ line }: { readonly line: PurchaseOrderLine }) {
  const items = line.tooling?.specNos ?? [];
  return (
    <CutShort text={items.join(", ")} className="max-w-40">
      {items.map((no, i) => (
        <span key={no}>
          {i > 0 && ", "}
          <SpecLink specNo={no} />
        </span>
      ))}
    </CutShort>
  );
}

/** A tooling line's die type or colours, then what the maker needs to know. */
export const toolSpecText = (line: PurchaseOrderLine) => {
  const t = line.tooling;
  if (!t) return "";
  return [
    ...(t.dieType ? [t.dieTypeName ?? t.dieType] : []),
    ...(t.colours.length > 0 ? [t.colours.join(", ")] : []),
    ...makerFacts(line),
  ].join(" · ");
};

/** The approved CAD or artwork that goes with a tooling line, or a warning that there is none. */
export function ToolDrawing({ line }: { readonly line: PurchaseOrderLine }) {
  const t = line.tooling;
  if (t?.drawing) {
    return (
      <span className="text-success-ink" data-whole="">
        {drawingLabel(t.drawing)} approved {formatDate(t.drawing.approvedAt)}
      </span>
    );
  }
  if (!t || !needsDrawing(line)) return "—";
  return (
    <span className="text-warning-ink inline-flex items-center gap-1" role="note" data-whole="">
      <TriangleAlertIcon className="size-3" />
      No approved {t.kind === "die" ? "CAD" : "artwork"}
    </span>
  );
}

/** Whether the tool matched its CAD or artwork when it was received. */
export function ToolCheck({ line }: { readonly line: PurchaseOrderLine }) {
  const t = line.tooling;
  if (!t || t.matches === null) return "—";
  const drawing = t.kind === "die" ? "CAD" : "artwork";
  return (
    <CutShort
      className={cn("max-w-64", t.matches ? "text-success-ink" : "text-critical-ink")}
      text={
        t.matches
          ? `Matched the ${drawing} when received`
          : `Did not match the ${drawing}${t.checkNote ? `: ${t.checkNote}` : ""}`
      }
    />
  );
}

/**
 * Whether a tooling line should go to the maker with an approved CAD (die) or artwork (plates):
 * a new tool, a replacement or a spare that is still to come. A repair is the tool itself.
 */
export const needsDrawing = (line: PurchaseOrderLine) =>
  line.tooling !== null &&
  !line.tooling.repair &&
  line.status !== "cancelled" &&
  line.status !== "complete";

/** The lines of a tooling PO going out without their approved CAD or artwork (Trello card 114). */
export const linesWithoutDrawing = (order: PurchaseOrder) =>
  order.lines.filter((l) => needsDrawing(l) && l.tooling?.drawing === null);

/** What the maker needs to know: number up, die or print size, press sheet, board. */
export const makerFacts = (line: PurchaseOrderLine): ReadonlyArray<string> => {
  const t = line.tooling;
  if (!t) return [];
  const size = sizeInches([t.width16ths, t.length16ths]);
  const sheet = sizeInches([t.sheetWidth16ths, t.sheetLength16ths]);
  return [
    t.kind === "die" && t.numberUp > 0 ? `${t.numberUp} up` : null,
    size ? `${t.kind === "die" ? "Die size" : "Print size"} ${size}` : null,
    t.kind === "die" && sheet ? `Press sheet ${sheet}` : null,
    t.kind === "die" && t.board ? `Board ${t.board}` : null,
  ].filter((f): f is string => f !== null);
};

/** A PO's tooling lines, to say which one a file goes with. */
export const toolingLineChoices = (order: PurchaseOrder): ReadonlyArray<PoLineChoice> =>
  order.lines
    .filter((l) => l.tooling !== null && l.status !== "cancelled")
    .map((l) => ({
      id: l.id,
      label: `${l.lineNo} · ${l.tooling?.kind === "die" ? "Die" : "Plates"}${
        l.tooling && l.tooling.specNos.length > 0 ? ` for ${l.tooling.specNos.join(", ")}` : ""
      }`,
    }));

/** A line's cost in the home currency: its own value on a home-currency PO. */
const costOf = (order: PurchaseOrder, line: PurchaseOrderLine) =>
  order.currencyCode === HOME_CURRENCY ? line.value : line.localValue;

/**
 * Cost vs charge: each tooling line's cost next to what customers are charged for what it buys
 * (the die or plate charges on the quotes it fills), and the difference. For staff who see
 * costs; nothing on a PO with no tooling lines.
 */
export function ToolingCostPanel({ order }: { readonly order: PurchaseOrder }) {
  const lines = order.lines.filter((l) => l.tooling !== null && l.status !== "cancelled");
  if (lines.length === 0 || order.totalValue === null) return null;
  const rows = lines.map((line) => ({
    line,
    cost: costOf(order, line),
    charge: line.tooling?.charge ?? null,
  }));
  const totalCost = rows.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  const totalCharge = rows.reduce((sum, r) => sum + (r.charge ?? 0), 0);
  return (
    <Panel
      title="Cost vs charge"
      description={`What the tooling costs, ${HOME_CURRENCY}, and what customers are charged for it`}
      contentClassName="px-0 pb-1"
    >
      <table className={cn("w-full text-sm", condensedTable)} aria-label="Cost vs charge">
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="py-1.5 pl-5 text-left font-medium">Line</th>
            <th className="py-1.5 text-right font-medium">Cost</th>
            <th className="py-1.5 text-right font-medium">Charged</th>
            <th className="py-1.5 pr-5 text-right font-medium">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ line, cost, charge }) => (
            <tr key={line.id}>
              <td className="py-1.5 pl-5">
                {line.lineNo} · {line.tooling?.kind === "die" ? "Die" : "Plates"}
              </td>
              <td className="py-1.5 text-right tabular">
                {cost === null ? "—" : formatMoney(cost)}
              </td>
              <td className="py-1.5 text-right tabular">
                {charge === null ? "Not charged" : formatMoney(charge)}
              </td>
              <td className="py-1.5 pr-5 text-right">
                <Difference cost={cost} charge={charge} />
              </td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="border-t font-medium">
              <td className="py-1.5 pl-5">Total</td>
              <td className="py-1.5 text-right tabular">{formatMoney(totalCost)}</td>
              <td className="py-1.5 text-right tabular">{formatMoney(totalCharge)}</td>
              <td className="py-1.5 pr-5 text-right">
                <Difference cost={totalCost} charge={totalCharge} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}

/** Charge less cost: green when the charge covers the cost, red when it falls short. */
export function Difference({
  cost,
  charge,
}: {
  readonly cost: number | null;
  readonly charge: number | null;
}) {
  if (cost === null) return <span className="text-muted-foreground">—</span>;
  const diff = Math.round(((charge ?? 0) - cost) * 100) / 100;
  return (
    <span
      className={cn("tabular", diff >= 0 ? "text-success-ink" : "text-critical-ink")}
      title={diff >= 0 ? "The charge covers the cost" : "The charge does not cover the cost"}
    >
      {diff > 0 ? "+" : ""}
      {formatMoney(diff)}
    </span>
  );
}

/**
 * The files that go to the die maker or plate supplier with the PO: CADs, artwork, drawings,
 * each for a line or for the whole PO. Only the current, approved revision of a drawing goes;
 * older ones stay, marked old. Receiving a line puts its files on the die or plate record
 * (Trello card 114). Below, the items' own CADs and artwork, to put on the PO without
 * uploading them again.
 */
export function ToolingFiles({ order }: { readonly order: PurchaseOrder }) {
  if (order.type !== "tooling") return null;
  const lines = toolingLineChoices(order);
  return (
    <div className="grid gap-4">
      <RecordFiles
        kind="purchaseOrder"
        recordKey={String(order.poNo)}
        title="Files for the maker"
        description="CADs, artwork and drawings sent with this PO. Only the current, approved revision of each goes; receiving a line puts its files on the die or plate."
        poLines={lines}
      />
      <ItemDrawings order={order} />
    </div>
  );
}

/**
 * The CADs and artwork on the items a tooling PO's lines are for, each with Add to PO (Trello
 * card 114): the file is put on the PO for its line, keeping its revision and approval, without
 * uploading it again. Nothing for staff who can't see items' files or change the PO's.
 */
function ItemDrawings({ order }: { readonly order: PurchaseOrder }) {
  const { can } = useAccess();
  if (!canViewAttachments("spec", can) || !canEditAttachments("purchaseOrder", can)) return null;
  const lines = order.lines.filter(
    (l) => l.tooling !== null && l.status !== "cancelled" && l.tooling.specNos.length > 0,
  );
  if (lines.length === 0) return null;
  return (
    <Panel
      title="On the items"
      description="The items' CADs and artwork. Add one to the PO to send it to the maker; it keeps its revision and approval."
    >
      <div className="grid gap-3">
        {lines.flatMap((line) =>
          (line.tooling?.specNos ?? []).map((specNo) => (
            <ItemDrawingList
              key={`${line.id}-${specNo}`}
              order={order}
              line={line}
              specNo={specNo}
            />
          )),
        )}
      </div>
    </Panel>
  );
}

function ItemDrawingList({
  order,
  line,
  specNo,
}: {
  readonly order: PurchaseOrder;
  readonly line: PurchaseOrderLine;
  readonly specNo: string;
}) {
  const copy = useAtomSet(copyAttachmentsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState<number | null>(null);
  const itemFiles = AsyncResult.getOrElse(
    useAtomValue(attachmentsQuery("spec", specNo)),
    () => [] as ReadonlyArray<Attachment>,
  );
  const onPo = AsyncResult.getOrElse(
    useAtomValue(attachmentsQuery("purchaseOrder", String(order.poNo))),
    () => [] as ReadonlyArray<Attachment>,
  );
  const drawings = itemFiles.filter((f) => f.drawing !== null);
  if (drawings.length === 0) return null;
  const already = (f: Attachment) =>
    onPo.some(
      (p) =>
        p.copiedFrom === `item ${specNo}` && p.fileName === f.fileName && p.revision === f.revision,
    );
  const add = async (file: Attachment) => {
    setBusy(file.id);
    const exit = await copy({
      payload: {
        kind: "purchaseOrder",
        key: String(order.poNo),
        ids: [file.id],
        poLineId: line.id,
      },
      reactivityKeys: [attachmentsKey],
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) toast.success(`${file.fileName} added to PO ${order.poNo}`);
    else toast.error(describeExit(exit));
  };
  return (
    <div className="grid gap-1.5">
      <span className="text-muted-foreground text-xs">
        Line {line.lineNo} · item {specNo}
      </span>
      <ul className="divide-y rounded-lg border" aria-label={`Drawings on item ${specNo}`}>
        {drawings.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                f.drawingStatus === "old" && "text-muted-foreground line-through",
              )}
            >
              {f.fileName}
            </span>
            <DrawingBadge file={f} />
            {already(f) ? (
              <span className="text-muted-foreground text-xs">On the PO</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                disabled={busy !== null}
                aria-label={`Add ${f.fileName} to the PO`}
                onClick={() => void add(f)}
              >
                {busy === f.id ? <Loader2Icon className="animate-spin" /> : <CopyPlusIcon />}
                Add to PO
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A tooling line on the printed PO: "Die no. RL-0310 · Flatbed · for items ZZ0001". */
export const toolingLineText = (line: PurchaseOrderLine): string | null => {
  const t = line.tooling;
  if (!t) return null;
  return [
    t.number
      ? `${t.kind === "die" ? "Die" : "Plate"} no. ${t.number}`
      : `New ${t.kind === "die" ? "die" : "plates"}: number to be confirmed`,
    t.dieTypeName ?? t.dieType,
    t.colours.length > 0 ? `Colours: ${t.colours.join(", ")}` : null,
    t.specNos.length > 0 ? `For our items ${t.specNos.join(", ")}` : null,
    ...makerFacts(line),
    t.drawing ? `Made to ${drawingLabel(t.drawing)} (${t.drawing.fileName})` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

/** The files that go to the maker with a tooling PO: all but old revisions of a drawing. */
export const filesToSend = (files: ReadonlyArray<Attachment>) =>
  files.filter((f) => f.drawingStatus !== "old");

/**
 * The files sent with a tooling PO (CADs, artwork), listed on the printed order so the maker
 * knows what to expect with it, each drawing with its revision. Old revisions are left off.
 * Nothing while they load, or when there are none.
 */
export function EnclosedFiles({ poNo }: { readonly poNo: number }) {
  const files = filesToSend(
    AsyncResult.getOrElse(
      useAtomValue(attachmentsQuery("purchaseOrder", String(poNo))),
      () => [] as ReadonlyArray<Attachment>,
    ),
  );
  if (files.length === 0) return null;
  return (
    <div data-testid="po-enclosed-files">
      <SectionHeading>Files sent with this order</SectionHeading>
      <ul className="list-disc pl-5">
        {files.map((f) => (
          <li key={f.id}>
            {f.fileName}
            {drawingLabel(f) ? ` · ${drawingLabel(f)}` : ""}
            {f.note ? ` (${f.note})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
