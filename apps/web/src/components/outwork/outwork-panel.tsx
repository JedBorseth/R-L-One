import { useAtomValue } from "@effect/atom-react";
import type { ListOutworkInput, OutworkItem, OutworkStatus } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Code, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { OrderRef } from "@/components/links";
import { DueDate } from "@/components/purchasing/po-meta";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { outworkQuery } from "@/rpc/outwork";
import { type OutworkTarget, RaiseOutworkDialog } from "./raise-outwork-dialog";
import { SendOutDialog } from "./send-out-dialog";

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
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listOutwork"), () => outworkQuery(filter)));
  const [raising, setRaising] = useState<OutworkTarget | null>(null);
  const [sending, setSending] = useState<OutworkItem | null>(null);
  const items = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (items.length === 0) return null;
  const canRaise = canCall("raiseOutworkOrder");
  const canSend = canCall("recordOutworkSend");
  const canOpenPo = canCall("getPurchaseOrder");
  return (
    <Panel title="Outwork" description={description} contentClassName="px-0 pb-1">
      <Table>
        <TableHeader>
          <TableRow>
            {showJob && <TableHead className="pl-5">Job</TableHead>}
            <TableHead className={showJob ? undefined : "pl-5"}>Work</TableHead>
            <TableHead>Supplier</TableHead>
            <TableHead>Progress</TableHead>
            <TableHead>Due back</TableHead>
            <TableHead className="pr-5">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const live =
              item.status === "ordered" || item.status === "out" || item.status === "part_back";
            const target = item.status === "to_order" ? targetOf(item) : null;
            const lastSend = item.sends[item.sends.length - 1];
            return (
              <TableRow key={`${item.operationId ?? "item"}-${item.poLineId ?? "none"}`}>
                {showJob && (
                  <TableCell className="pl-5">
                    <div className="flex flex-col leading-tight">
                      {item.woNo !== null ? (
                        <Link
                          to="/production/$woNo"
                          params={{ woNo: String(item.woNo) }}
                          className="hover:text-brand underline-offset-4 hover:underline"
                        >
                          <Code>{item.woNo}</Code>
                        </Link>
                      ) : (
                        item.orderNo !== null && (
                          <OrderRef
                            customerPo={item.customerPo}
                            orderNo={item.orderNo}
                            lineNo={item.lineNo}
                          />
                        )
                      )}
                      <span className="text-muted-foreground text-xs">
                        {item.customerName ?? "Stock job"}
                      </span>
                    </div>
                  </TableCell>
                )}
                <TableCell className={showJob ? "max-w-44" : "max-w-72 pl-5"}>
                  <div className="flex flex-col leading-tight">
                    <span className="font-medium">
                      {item.kind === "whole_item"
                        ? "Whole item"
                        : `Step ${item.seq} · ${item.process ?? item.processCode}`}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {item.partNo} {item.description}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  {item.poNo === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <div className="flex flex-col leading-tight">
                      <span className="max-w-44 truncate">{item.supplierName}</span>
                      <span className="text-muted-foreground text-xs">
                        {canOpenPo ? (
                          <Link
                            to="/purchasing/$poNo"
                            params={{ poNo: String(item.poNo) }}
                            className="hover:text-brand underline-offset-4 hover:underline"
                          >
                            PO <Code>{item.poNo}</Code>
                          </Link>
                        ) : (
                          <>
                            PO <Code>{item.poNo}</Code>
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-1 leading-tight">
                    <OutworkStatusBadge status={item.status} />
                    {item.poNo !== null && (
                      <span
                        className="text-muted-foreground text-xs tabular"
                        title={lastSend && `Last sent ${formatDate(lastSend.sentOn)}`}
                      >
                        {item.sentQty > 0 && `${formatNumber(item.sentQty)} sent · `}
                        {formatNumber(item.receivedQty)} of {formatNumber(item.quantity)} back
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <DueDate dueOn={item.dueBackOn} settled={item.status === "back"} stacked />
                </TableCell>
                <TableCell className="pr-5">
                  <div className="flex justify-end gap-2">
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
                    {live && item.poNo !== null && canCall("receiveGoods") && (
                      <Button size="sm" variant="outline" asChild>
                        <Link to="/purchasing/$poNo" params={{ poNo: String(item.poNo) }}>
                          Receive
                        </Link>
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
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
