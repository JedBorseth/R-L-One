import { useAtomValue } from "@effect/atom-react";
import type { ListOutworkInput, OutworkItem, OutworkStatus } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Code, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { JobLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { DueDate } from "@/components/purchasing/po-meta";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { openedLater } from "@/lib/preloadable";
import { queryIf } from "@/rpc/allowed";
import { outworkQuery } from "@/rpc/outwork";
import type { OutworkTarget } from "./raise-outwork-dialog";
import { SendOutDialog } from "./send-out-dialog";

const RaiseOutworkDialog = openedLater(() =>
  import("./raise-outwork-dialog").then((m) => m.RaiseOutworkDialog),
);

const statusLabel: Record<OutworkStatus, { readonly label: string; readonly tone: Tone }> = {
  to_order: { label: "No PO yet", tone: "warning" },
  ordered: { label: "On order", tone: "info" },
  out: { label: "With supplier", tone: "info" },
  part_back: { label: "Part back", tone: "brand" },
  back: { label: "Back", tone: "success" },
};

export function OutworkStatusBadge({ status }: { readonly status: OutworkStatus }) {
  const { label, tone } = statusLabel[status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

/** The order the work goes through its states in, for sorting. */
const STATUS_ORDER: ReadonlyArray<OutworkStatus> = [
  "to_order",
  "ordered",
  "out",
  "part_back",
  "back",
];

/** What to raise a purchase order for, from a step that has none. */
export const targetOf = (item: OutworkItem): OutworkTarget | null =>
  item.operationId === null || item.woNo === null
    ? null
    : {
        kind: "step",
        operationId: item.operationId,
        woNo: item.woNo,
        seq: item.seq ?? 0,
        processCode: item.processCode,
        quantity: item.stepRemainingQty ?? 0,
        itemText: `${item.partNo} ${item.description}`.trim(),
      };

/**
 * Work with suppliers: which step or item, on which purchase order, what went out and came
 * back, and when the rest is due. Shown on a job, an order and the planning screen; nothing
 * when there is none.
 */
export function OutworkPanel({
  filter,
  description,
  showJob = false,
}: {
  readonly filter: ListOutworkInput;
  readonly description: string;
  /** Name each row's job and customer (not needed on the job's own screen). */
  readonly showJob?: boolean;
}) {
  const { can, canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listOutwork"), () => outworkQuery(filter)));
  const [raising, setRaising] = useState<OutworkTarget | null>(null);
  const [sending, setSending] = useState<OutworkItem | null>(null);
  const items = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (items.length === 0) return null;
  const canRaise = canCall("raiseOutworkOrder");
  const canSend = canCall("recordOutworkSend");
  const canOpenPo = canCall("getPurchaseOrder");
  const canOpenOrder = canCall("getSalesOrder");
  const canReceive = can("goods.receive");
  const columns: ReadonlyArray<Column<OutworkItem>> = [
    ...(showJob
      ? [
          {
            header: "Job",
            sort: (item: OutworkItem) => item.woNo ?? item.orderNo,
            cell: (item: OutworkItem) =>
              item.woNo !== null ? (
                <JobLink woNo={item.woNo} />
              ) : item.orderNo !== null ? (
                <OneLine
                  text={[
                    item.customerPo && `PO ${item.customerPo}`,
                    orderNumber({ orderNo: item.orderNo, lineNo: item.lineNo }),
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  className="max-w-36 2xl:max-w-56"
                >
                  <OrderRef
                    customerPo={item.customerPo}
                    orderNo={item.orderNo}
                    lineNo={item.lineNo}
                    link={canOpenOrder}
                  />
                </OneLine>
              ) : (
                "—"
              ),
          },
          {
            header: "Customer",
            priority: 1 as const,
            sort: (item: OutworkItem) => item.customerName ?? "Stock job",
            cell: (item: OutworkItem) => (
              <OneLine className="max-w-44">{item.customerName ?? "Stock job"}</OneLine>
            ),
          },
        ]
      : []),
    {
      header: "Work",
      sort: (item) => item.seq,
      cell: (item) => (
        <span data-whole="" className="font-medium">
          {item.kind === "whole_item"
            ? "Whole item"
            : `Step ${item.seq} · ${item.process ?? item.processCode}`}
        </span>
      ),
    },
    {
      header: "Item",
      priority: 2,
      sort: (item) => item.partNo,
      cell: (item) => <Code>{item.partNo}</Code>,
    },
    {
      header: "Description",
      priority: 3,
      sort: (item) => item.description,
      cell: (item) => <OneLine className="max-w-44">{item.description}</OneLine>,
    },
    {
      header: "Supplier",
      sort: (item) => item.supplierName ?? item.quoted?.supplier,
      cell: (item) => (
        <OneLine className="max-w-36 2xl:max-w-56">
          {item.supplierName ?? (item.quoted?.supplier ? `Quoted: ${item.quoted.supplier}` : null)}
        </OneLine>
      ),
    },
    {
      header: "PO",
      sort: (item) => item.poNo,
      cell: (item) =>
        item.poNo === null ? (
          "—"
        ) : canOpenPo ? (
          <PurchaseOrderLink poNo={item.poNo} />
        ) : (
          <Code>{item.poNo}</Code>
        ),
    },
    {
      header: "Status",
      sort: (item) => STATUS_ORDER.indexOf(item.status),
      cell: (item) => <OutworkStatusBadge status={item.status} />,
    },
    {
      header: "Sent",
      numeric: true,
      priority: 2,
      sort: (item) => item.sentQty,
      cell: (item) => (item.sentQty > 0 ? formatNumber(item.sentQty) : "—"),
    },
    {
      header: "Last sent",
      priority: 3,
      sort: (item) => item.sends[item.sends.length - 1]?.sentOn,
      cell: (item) => {
        const last = item.sends[item.sends.length - 1];
        return last ? formatDate(last.sentOn) : "—";
      },
    },
    {
      header: "Back",
      numeric: true,
      priority: 1,
      sort: (item) => item.receivedQty,
      cell: (item) =>
        item.poNo === null
          ? "—"
          : `${formatNumber(item.receivedQty)} of ${formatNumber(item.quantity)}`,
    },
    {
      header: "Due back",
      sort: (item) => item.dueBackOn,
      cell: (item) => (
        <span data-whole="">
          <DueDate dueOn={item.dueBackOn} settled={item.status === "back"} />
        </span>
      ),
    },
    {
      header: <span className="sr-only">Actions</span>,
      cell: (item) => {
        const live =
          item.status === "ordered" || item.status === "out" || item.status === "part_back";
        const target = item.status === "to_order" ? targetOf(item) : null;
        return (
          <span className="flex justify-end gap-1.5">
            {target && canRaise && (
              <Button size="sm" variant="outline" onClick={() => setRaising(target)}>
                Raise PO
              </Button>
            )}
            {live && canSend && (
              <Button size="sm" variant="outline" onClick={() => setSending(item)}>
                Send out
              </Button>
            )}
            {live && item.poNo !== null && canReceive && (
              <Button size="sm" variant="outline" asChild>
                <Link to="/purchasing/$poNo" params={{ poNo: String(item.poNo) }}>
                  Receive
                </Link>
              </Button>
            )}
          </span>
        );
      },
    },
  ];
  return (
    <Panel title="Outwork" description={description}>
      <DataTable
        rows={items}
        columns={columns}
        rowKey={(item) => `${item.operationId ?? "item"}-${item.poLineId ?? "none"}`}
      />
      <RaiseOutworkDialog target={raising} onClose={() => setRaising(null)} />
      <SendOutDialog
        line={
          sending?.poLineId == null || sending.poNo === null
            ? null
            : {
                poLineId: sending.poLineId,
                poNo: sending.poNo,
                supplierName: sending.supplierName ?? "the supplier",
                sentQty: sending.sentQty,
                suggestedQty: suggestSend(sending),
              }
        }
        onClose={() => setSending(null)}
      />
    </Panel>
  );
}

/** What is left to send: pieces not sent yet, for a line counted in pieces. */
const suggestSend = (item: OutworkItem) =>
  item.unitCode === "LOT" ? undefined : Math.max(item.quantity - item.sentQty, 0) || undefined;
