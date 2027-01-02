import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { OrderLinePriceChange, OutdatedOrderLine, SalesOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowUpCircleIcon, BadgeDollarSignIcon, LockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { JobLink, OrderLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import type { ChangeableLine } from "@/components/orders/change-item-dialog";
import { Button } from "@/components/ui/button";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { palletPriceText } from "@/lib/pallet-charge";
import { openedLater } from "@/lib/preloadable";
import { decideOrderLinePriceChangeAtom, outdatedOrderLinesQuery } from "@/rpc/item-versions";
import { changeOrderLineItemAtom, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specsKey } from "@/rpc/specs";

const ChangeItemDialog = openedLater(() =>
  import("@/components/orders/change-item-dialog").then((m) => m.ChangeItemDialog),
);

/**
 * Open lines on an older version of their item (Trello card 60): when a
 * correction is made as a new version, "Switch to latest version" moves the line and its
 * unstarted job to it (`changeOrderLineItem`). A line whose job has started, or that has
 * shipped, stays on its version, and the notice says why.
 */

const changeable = (line: OutdatedOrderLine): ChangeableLine => ({
  id: line.lineId,
  lineNo: line.lineNo,
  partNo: line.partNo,
  specNo: line.specNo,
  versionNo: line.versionNo,
  currencyCode: line.currencyCode,
  exchangeRate: line.exchangeRate,
});

function useOutdated(
  filter: { readonly orderNo: number } | { readonly woNo: number } | { readonly specNo: string },
) {
  const { canCall } = useAccess();
  const result = useAtomValue(outdatedOrderLinesQuery(filter));
  return canCall("listOutdatedOrderLines") && AsyncResult.isSuccess(result) ? result.value : [];
}

/** One notice per line of an order, or a job's line, on an older version. */
export function OutdatedVersionNotices({
  filter,
}: {
  readonly filter: { readonly orderNo: number } | { readonly woNo: number };
}) {
  const lines = useOutdated(filter);
  // The dialog is kept here, not in the notice: once the line is switched it is no longer on
  // an older version and its notice goes, while the dialog still shows what to check.
  const [chosen, setChosen] = useState<OutdatedOrderLine | null>(null);
  return (
    <>
      {lines.length > 0 && (
        <div className="grid gap-2">
          {lines.map((line) => (
            <OutdatedNotice
              key={line.lineId}
              line={line}
              job={"woNo" in filter}
              onSwitch={() => setChosen(line)}
            />
          ))}
        </div>
      )}
      <SwitchDialog line={chosen} onClose={() => setChosen(null)} />
    </>
  );
}

/** The switch dialog for the line chosen, at its item's latest version. */
function SwitchDialog({
  line,
  onClose,
}: {
  readonly line: OutdatedOrderLine | null;
  readonly onClose: () => void;
}) {
  if (line === null) return null;
  return (
    <ChangeItemDialog
      line={changeable(line)}
      versionNo={line.latestVersionNo}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    />
  );
}

function OutdatedNotice({
  line,
  job,
  onSwitch,
}: {
  readonly line: OutdatedOrderLine;
  /** On the job's page: says "This job" rather than naming the line. */
  readonly job: boolean;
  readonly onSwitch: () => void;
}) {
  const { canCall } = useAccess();
  const locked = line.lockedReason !== null;
  const what = job
    ? `This job is for ${line.partNo}`
    : `Line ${line.lineNo} is for ${line.partNo}${line.woNo === null ? "" : ` (job ${line.woNo})`}`;
  return (
    <div
      role="status"
      data-testid="outdated-version-notice"
      className={
        locked
          ? "bg-muted text-muted-foreground flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
          : "bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
      }
    >
      {locked ? (
        <LockIcon className="size-4 shrink-0" />
      ) : (
        <ArrowUpCircleIcon className="size-4 shrink-0" />
      )}
      <span className="flex-1">
        {what}; <Code>{line.latestPartNo}</Code> is the latest approved version.{" "}
        {locked
          ? `It is locked to its version: ${line.lockedReason}`
          : "Switch to it so the order and job sheet make the corrected item."}
      </span>
      {!locked && canCall("changeOrderLineItem") && (
        <Button size="sm" onClick={onSwitch}>
          Switch to latest version
        </Button>
      )}
    </div>
  );
}

/** `onSwitch` is left out for staff who may not change a line's item. */
const outdatedColumns = (
  lines: ReadonlyArray<OutdatedOrderLine>,
  onSwitch: ((line: OutdatedOrderLine) => void) | undefined,
): ReadonlyArray<Column<OutdatedOrderLine>> => [
  {
    header: "Order",
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
    sort: (l) => `${l.orderNo}/${l.lineNo}`,
  },
  {
    header: "Customer",
    cell: (l) => <OneLine className="max-w-36 2xl:max-w-56">{l.customerName}</OneLine>,
    sort: (l) => l.customerName,
  },
  { header: "Item", cell: (l) => <Code>{l.partNo}</Code>, sort: (l) => l.partNo },
  {
    header: "Job",
    cell: (l) => (l.woNo === null ? "—" : <JobLink woNo={l.woNo} />),
    sort: (l) => l.woNo,
    priority: 3,
  },
  {
    header: "To ship",
    cell: (l) => formatInteger(l.outstandingQty),
    sort: (l) => l.outstandingQty,
    numeric: true,
  },
  { header: "Due", cell: (l) => formatDate(l.dueOn), sort: (l) => l.dueOn },
  ...(lines.some((l) => l.lockedReason !== null)
    ? [
        {
          header: "Why it stays",
          cell: (l: OutdatedOrderLine) =>
            l.lockedReason !== null && (
              // Fills the room left and is cut short to fit it; the whole sentence is its title.
              <span
                data-whole=""
                className="text-muted-foreground flex min-w-32 items-center gap-1 [contain:inline-size]"
                title={l.lockedReason}
              >
                <LockIcon className="size-3 shrink-0" />
                <span className="truncate">{l.lockedReason}</span>
              </span>
            ),
          className: fillColumn,
          priority: 1 as const,
        },
      ]
    : []),
  ...(onSwitch && lines.some((l) => l.lockedReason === null)
    ? [
        {
          header: <span className="sr-only">Actions</span>,
          cell: (l: OutdatedOrderLine) =>
            l.lockedReason === null && (
              <Button size="sm" variant="outline" onClick={() => onSwitch(l)}>
                Switch
              </Button>
            ),
          className: "text-right",
        },
      ]
    : []),
];

/**
 * On a new version's item page: the open orders and jobs still on an older version, each with
 * "Switch", and "Switch all that can" (each keeping its price).
 */
export function OutdatedLinesPanel({ specNo }: { readonly specNo: string }) {
  const lines = useOutdated({ specNo });
  const { canCall } = useAccess();
  const change = useAtomSet(changeOrderLineItemAtom, { mode: "promiseExit" });
  const [switching, setSwitching] = useState(false);
  const [chosen, setChosen] = useState<OutdatedOrderLine | null>(null);
  const mayChange = canCall("changeOrderLineItem");
  const switchable = lines.filter((l) => l.lockedReason === null);

  const switchAll = async () => {
    setSwitching(true);
    const refused: Array<string> = [];
    let moved = 0;
    for (const line of switchable) {
      const exit = await change({
        payload: { lineId: line.lineId, specNo: line.specNo, versionNo: line.latestVersionNo },
        reactivityKeys: [salesOrdersKey, productionKey, specsKey],
      });
      if (Exit.isSuccess(exit)) moved += 1;
      else refused.push(`Order ${line.orderNo} line ${line.lineNo}: ${describeExit(exit)}`);
    }
    setSwitching(false);
    if (moved > 0) {
      toast.success(
        `${moved} line${moved === 1 ? "" : "s"} switched to the latest version: reprint their job sheets`,
      );
    }
    if (refused.length > 0) {
      toast.error(`${refused.length} could not be switched`, {
        description: refused.join("\n"),
      });
    }
  };

  return (
    <>
      {lines.length > 0 && (
        <Panel
          title="Open orders still on an older version"
          description="Switch them so the order and job sheet make this version. A started job stays on its version."
          action={
            mayChange &&
            switchable.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={switching}
                onClick={() => void switchAll()}
              >
                {switching ? "Switching…" : `Switch all that can (${switchable.length})`}
              </Button>
            )
          }
        >
          <div data-testid="outdated-lines">
            <DataTable
              rows={lines}
              columns={outdatedColumns(lines, mayChange ? setChosen : undefined)}
              rowKey={(line) => line.lineId}
            />
          </div>
        </Panel>
      )}
      {/* Outside the panel: switched, the last line takes the panel with it, and a dialog in it
          would start again and say the line can't be changed to the version it is now on. */}
      <SwitchDialog line={chosen} onClose={() => setChosen(null)} />
    </>
  );
}

/**
 * On a cancelled order: the tooling it was to bill that nobody is billed for now, though the item
 * is on other orders without it.
 */
export function UnbilledToolingNotice({ order }: { readonly order: SalesOrder }) {
  if (order.unbilledTooling.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Tooling not billed"
      className="bg-warning-soft text-warning-ink grid gap-1 rounded-xl px-4 py-3 text-sm"
    >
      {order.unbilledTooling.map((t) => (
        <p key={t.specNo}>
          Tooling for item <SpecLink specNo={t.specNo} /> is now unbilled: this order was cancelled
          before its {t.charges.map((c) => c.toLowerCase()).join(" and ")}{" "}
          {t.charges.length === 1 ? "was" : "were"} invoiced. Add{" "}
          {t.charges.length === 1 ? "it" : "them"} with Edit charges on order{" "}
          {t.orderNos.map((orderNo, i) => (
            <span key={orderNo}>
              {i > 0 && " or "}
              <OrderLink orderNo={orderNo} />
            </span>
          ))}
          , or on a manual invoice once that has shipped.
        </p>
      ))}
    </div>
  );
}

/**
 * New item prices awaiting approval on the order (asked for by someone without `prices.edit`
 * when a line changed item), and prices below the quoted ones: those waiting for a quote approver,
 * and those taken or refused, with the reason given.
 */
export function PriceChangeNotices({ order }: { readonly order: SalesOrder }) {
  const { unitPrice } = usePriceUnits();
  if (order.priceChanges.length === 0 && order.priceCuts.length === 0) return null;
  return (
    <div className="grid gap-2">
      {order.priceCuts.length > 0 && (
        <ul
          aria-label="Prices below the quoted ones"
          className="bg-muted/50 text-muted-foreground grid gap-1 rounded-xl px-4 py-3 text-sm"
        >
          {order.priceCuts.map((c) => (
            <li key={c.id}>
              <span className="text-foreground font-medium">
                Line {c.lineNo}: price {c.status === "rejected" ? "cut refused" : "cut"}
              </span>
              {c.fromPrice !== null &&
                c.price !== null &&
                ` from ${unitPrice(c.fromPrice, c.priceUnitCode, order)} to ${unitPrice(c.price, c.priceUnitCode, order)}`}
              {c.reason && `: "${c.reason}"`}. {c.by ?? "Someone"}, {formatDate(c.at)}
              {c.status === "approved" && c.decidedBy && `; approved by ${c.decidedBy}`}
              {c.status === "rejected" && c.decidedBy && `; refused by ${c.decidedBy}`}
            </li>
          ))}
        </ul>
      )}
      {order.priceChanges.map((change) => (
        <PriceChangeNotice key={change.id} change={change} order={order} />
      ))}
    </div>
  );
}

function PriceChangeNotice({
  change,
  order,
}: {
  readonly change: OrderLinePriceChange;
  readonly order: SalesOrder;
}) {
  const { can, canCall } = useAccess();
  const { unitPrice } = usePriceUnits();
  const cut = change.kind === "cut";
  const decide = useAtomSet(decideOrderLinePriceChangeAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const onDecide = async (approve: boolean) => {
    setPending(true);
    const exit = await decide({
      payload: { id: change.id, approve },
      reactivityKeys: [salesOrdersKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        approve
          ? cut
            ? `Line ${change.lineNo} is at the approved price`
            : `Line ${change.lineNo} is on ${change.toPartNo}'s price`
          : `Line ${change.lineNo} keeps its price`,
      );
    } else {
      const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      toast.error("Couldn't decide the price change", {
        description:
          error?._tag === "Forbidden"
            ? "Only the people named as quote approvers can approve a price below the minimum margin."
            : describeExit(exit),
      });
    }
  };
  const prices =
    change.oldPrice !== null && change.newPrice !== null
      ? `: ${unitPrice(change.oldPrice, change.priceUnitCode, order)} ${cut ? "on file" : "now"}, ${unitPrice(change.newPrice, change.priceUnitCode, order)} ${cut ? "asked for" : `for ${change.toPartNo}`}`
      : "";
  const pallets =
    change.oldPalletPrice !== change.newPalletPrice
      ? `. Pallets: ${palletPriceText(change.oldPalletPrice, order)} now, ${palletPriceText(change.newPalletPrice, order)} for ${change.toPartNo}`
      : "";
  return (
    <div
      role="status"
      data-testid="price-change-notice"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <BadgeDollarSignIcon className="size-4 shrink-0" />
      <span className="flex-1">
        <span className="font-medium">
          Line {change.lineNo}: price {cut ? "cut" : "change"} awaiting approval
        </span>
        {cut
          ? `${prices}${change.approvalWhy ? `; ${change.approvalWhy}` : ""}. Asked${change.requestedBy ? ` by ${change.requestedBy}` : ""} on ${formatDate(change.requestedAt)}${change.reason ? `: "${change.reason}"` : ""}. The line keeps its price until it is approved.`
          : `${prices}${pallets}. Switched from ${change.fromPartNo}${change.requestedBy ? ` by ${change.requestedBy}` : ""} on ${formatDate(change.requestedAt)}; the line keeps its price until it is approved.`}
      </span>
      {canCall("decideOrderLinePriceChange") && (!cut || can("quotes.approve")) && (
        <span className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void onDecide(false)}
          >
            {cut ? "Refuse" : "Keep old price"}
          </Button>
          <Button size="sm" disabled={pending} onClick={() => void onDecide(true)}>
            {cut ? "Approve price" : "Approve new price"}
          </Button>
        </span>
      )}
    </div>
  );
}
