import { useAtomValue } from "@effect/atom-react";
import type { Attachment, PurchaseOrderLine } from "@rl-one/domain";
import {
  canEditAttachments,
  canViewAttachments,
  HOME_CURRENCY,
  type PurchaseOrder,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CopyPlusIcon, Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { DrawingBadge, drawingLabel } from "@/components/app/drawing-badge";
import { Panel } from "@/components/app/page";
import { type PoLineChoice, RecordFiles } from "@/components/app/record-files";
import { condensedTable } from "@/components/data-table/condensed";
import { SpecLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { attachmentsQuery } from "@/rpc/attachments";
import { makerFacts } from "./po-wording";
import { useCopyFile } from "./use-copy-file";
import { WarningList } from "./warnings";

/**
 * Tooling POs (Trello card 69): steel dies and print plates bought on their own PO, tied to the
 * register, the items and the job. What each line buys, the files that go to the maker with it,
 * and what it costs next to what the customer is charged.
 */

type LineTooling = NonNullable<PurchaseOrderLine["tooling"]>;

const toolName = (tool: LineTooling | null | undefined) =>
  tool?.kind === "die" ? "Die" : "Plates";
/** The drawing a tool is made to. */
const drawingOf = (tool: LineTooling | null | undefined) =>
  tool?.kind === "die" ? "CAD" : "artwork";

/** The die or plates a tooling line buys, linked to the register; a new one's number to come. */
export function ToolCell({ tool: t }: { readonly tool: LineTooling }) {
  return t.toolingId !== null ? (
    <Link
      to={t.kind === "die" ? "/tooling/dies" : "/tooling/plates"}
      search={{ q: t.number }}
      className="text-primary underline-offset-4 hover:underline"
      data-whole=""
    >
      {toolName(t)} {t.number}
    </Link>
  ) : (
    <span data-whole="">
      New {toolName(t).toLowerCase()}
      {t.number ? ` ${t.number}` : ", number to come"}
    </span>
  );
}

/** The items a tooling line's die or plates are for. */
export function ToolItems({ tool }: { readonly tool: LineTooling | null }) {
  const items = tool?.specNos ?? [];
  return (
    <OneLine text={items.join(", ")} className="max-w-40">
      {items.map((no, i) => (
        <span key={no}>
          {i > 0 && ", "}
          <SpecLink specNo={no} />
        </span>
      ))}
    </OneLine>
  );
}

/** A tooling line's die type or colours, then what the maker needs to know. */
export const toolSpecText = (line: PurchaseOrderLine) =>
  [
    line.tooling?.dieType && (line.tooling.dieTypeName ?? line.tooling.dieType),
    line.tooling?.colours.join(", "),
    ...makerFacts(line),
  ]
    .filter(Boolean)
    .join(" · ");

/** The approved CAD or artwork that goes with a tooling line, or a warning that there is none. */
export function ToolDrawing({ tool }: { readonly tool: LineTooling }) {
  return tool.drawing ? (
    <span className="text-success-ink" data-whole="">
      {drawingLabel(tool.drawing)} approved {formatDate(tool.drawing.approvedAt)}
    </span>
  ) : (
    <span className="text-warning-ink inline-flex items-center gap-1" role="note" data-whole="">
      <TriangleAlertIcon className="size-3" />
      No approved {drawingOf(tool)}
    </span>
  );
}

/** Whether the tool matched its CAD or artwork when it was received. */
export function ToolCheck({ tool: t }: { readonly tool: LineTooling }) {
  return (
    <OneLine
      className={cn("max-w-64", t.matches ? "text-success-ink" : "text-critical-ink")}
      text={
        t.matches
          ? `Matched the ${drawingOf(t)} when received`
          : `Did not match the ${drawingOf(t)}${t.checkNote ? `: ${t.checkNote}` : ""}`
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

const liveToolingLines = (order: PurchaseOrder) =>
  order.lines.flatMap((l) =>
    l.tooling !== null && l.status !== "cancelled" ? [{ ...l, tooling: l.tooling }] : [],
  );

/** A PO's tooling lines, to say which one a file goes with. */
export const toolingLineChoices = (order: PurchaseOrder): ReadonlyArray<PoLineChoice> =>
  liveToolingLines(order).map(({ id, lineNo, tooling }) => ({
    id,
    label: `${lineNo} · ${toolName(tooling)}${
      tooling.specNos.length > 0 ? ` for ${tooling.specNos.join(", ")}` : ""
    }`,
  }));

/**
 * Cost vs charge: each tooling line's cost next to what customers are charged for what it buys
 * (the die or plate charges on the quotes it fills), and the difference. For staff who see
 * costs; nothing on a PO with no tooling lines.
 */
export function ToolingCostPanel({ order }: { readonly order: PurchaseOrder }) {
  const lines = liveToolingLines(order);
  if (lines.length === 0 || order.totalValue === null) return null;
  const rows = lines.map(({ lineNo, tooling, value, localValue }) => ({
    name: `${lineNo} · ${toolName(tooling)}`,
    /** In the home currency. */
    cost: order.currencyCode === HOME_CURRENCY ? value : localValue,
    charge: tooling.charge,
  }));
  const total = {
    name: "Total",
    cost: rows.reduce((sum, r) => sum + (r.cost ?? 0), 0),
    charge: rows.reduce((sum, r) => sum + (r.charge ?? 0), 0),
  };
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
          {(rows.length > 1 ? [...rows, total] : rows).map((row) => (
            <tr key={row.name} className={row === total ? "border-t font-medium" : undefined}>
              <td className="py-1.5 pl-5">{row.name}</td>
              <td className="py-1.5 text-right tabular">{formatMoney(row.cost)}</td>
              <td className="py-1.5 text-right tabular">
                {row.charge === null ? "Not charged" : formatMoney(row.charge)}
              </td>
              <td className="py-1.5 pr-5 text-right">
                <Difference cost={row.cost} charge={row.charge} />
              </td>
            </tr>
          ))}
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
  return (
    <div className="grid gap-4">
      <RecordFiles
        kind="purchaseOrder"
        recordKey={String(order.poNo)}
        title="Files for the maker"
        description="CADs, artwork and drawings sent with this PO. Only the current, approved revision of each goes; receiving a line puts its files on the die or plate."
        poLines={toolingLineChoices(order)}
      />
      <ItemDrawings order={order} />
    </div>
  );
}

/**
 * The CADs and artwork on the items a tooling PO's lines are for, each with Add to PO (Trello
 * card 114): the file keeps its revision and approval. Nothing for staff who can't see items'
 * files or change the PO's.
 */
function ItemDrawings({ order }: { readonly order: PurchaseOrder }) {
  const { can } = useAccess();
  if (!canViewAttachments("spec", can) || !canEditAttachments("purchaseOrder", can)) return null;
  const items = liveToolingLines(order).flatMap((line) =>
    line.tooling.specNos.map((specNo) => ({ line, specNo })),
  );
  if (items.length === 0) return null;
  return (
    <Panel
      title="On the items"
      description="The items' CADs and artwork. Add one to the PO to send it to the maker; it keeps its revision and approval."
    >
      <div className="grid gap-3">
        {items.map(({ line, specNo }) => (
          <ItemDrawingList
            key={`${line.id}-${specNo}`}
            poNo={order.poNo}
            line={line}
            specNo={specNo}
          />
        ))}
      </div>
    </Panel>
  );
}

const noFiles = () => [] as ReadonlyArray<Attachment>;

function ItemDrawingList({
  poNo,
  line,
  specNo,
}: {
  readonly poNo: number;
  readonly line: PurchaseOrderLine;
  readonly specNo: string;
}) {
  const key = String(poNo);
  const copy = useCopyFile({ kind: "purchaseOrder", key, poLineId: line.id }, `PO ${poNo}`);
  const itemFiles = AsyncResult.getOrElse(useAtomValue(attachmentsQuery("spec", specNo)), noFiles);
  const onPo = AsyncResult.getOrElse(useAtomValue(attachmentsQuery("purchaseOrder", key)), noFiles);
  const drawings = itemFiles.filter((f) => f.drawing !== null);
  if (drawings.length === 0) return null;
  const already = (f: Attachment) =>
    onPo.some(
      (p) =>
        p.copiedFrom === `item ${specNo}` && p.fileName === f.fileName && p.revision === f.revision,
    );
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
                disabled={copy.busy}
                aria-label={`Add ${f.fileName} to the PO`}
                onClick={() => void copy.add(f)}
              >
                {copy.isAdding(f) ? <Loader2Icon className="animate-spin" /> : <CopyPlusIcon />}
                Add to PO
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A warning for each die or plate line with no current, approved CAD or artwork (Trello card 114). */
export function MissingDrawings({ order }: { readonly order: PurchaseOrder }) {
  return (
    <WarningList>
      {order.lines
        .filter((l) => needsDrawing(l) && l.tooling?.drawing === null)
        .map((l) => (
          <span key={l.id}>
            Line {l.lineNo} has no approved {drawingOf(l.tooling)}: a{" "}
            {l.tooling?.kind === "die" ? "die" : "plate set"} made from an old one is an expensive
            mistake. Approve the current one in Files for the maker first.
          </span>
        ))}
    </WarningList>
  );
}
