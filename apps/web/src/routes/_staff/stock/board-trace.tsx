import { type BoardLot, type BoardTraceJob, poRefText, type TrimMove } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useState } from "react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { submits } from "@/components/dialog-parts";
import {
  CustomerLink,
  JobLink,
  OrderLink,
  PartLink,
  PurchaseOrderLink,
  SpecLink,
} from "@/components/links";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { wide } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dateTime, formatDate, qty, text } from "@/lib/format";
import { code, searchParams } from "@/lib/search-params";
import { describePartNo, describeSheets } from "@/lib/units";
import { traceBoardPoAtom } from "@/rpc/stock";

/**
 * Trace a board PO (Trello #98 and #100; docs/departures.md, "Board is tracked by the sheet, by
 * PO"): for a recall, from the PO number on the supplier's load tag to every job and customer
 * order that used its board, as sheets, rolls, tracked trim or rack trim, and what of it is
 * still in stock.
 */
export const Route = createFileRoute("/_staff/stock/board-trace")({
  // A PO number is all digits, so it arrives from the URL as a number: `code` takes it as text.
  validateSearch: searchParams({ po: code }),
  component: BoardTracePage,
});

const useLabels: Record<BoardTraceJob["use"], string> = {
  sheets: "Sheets",
  rolls: "Roll",
  trim: "Trim ($0)",
  rack_trim: "Rack trim",
};

/** Sheets, or a roll's weight. */
const amount = (quantity: number, isRoll: boolean) =>
  isRoll ? `${qty(quantity)} lb` : qty(quantity);

const jobColumns: ReadonlyArray<Column<BoardTraceJob>> = [
  column(
    "Job",
    (j) => j.woNo,
    (woNo) => <JobLink woNo={woNo} />,
  ),
  column("Used as", (j) => useLabels[j.use]),
  {
    header: "Customer",
    cell: (j) =>
      j.customerCode === null ? (
        "—"
      ) : (
        <CustomerLink code={j.customerCode}>
          <OneLine>{j.customerName ?? j.customerCode}</OneLine>
        </CustomerLink>
      ),
    sort: (j) => j.customerName ?? j.customerCode,
  },
  {
    header: "Order",
    cell: (j) =>
      j.salesOrderNo === null ? (
        "Stock job"
      ) : (
        <OrderLink orderNo={j.salesOrderNo}>
          {j.salesOrderNo}
          {j.lineNo !== null ? `/${j.lineNo}` : ""}
        </OrderLink>
      ),
    sort: (j) => j.salesOrderNo,
  },
  column("Customer PO", (j) => j.customerPo, oneLine, { priority: 2 }),
  column(
    "Item",
    (j) => j.specNo,
    (specNo) => (specNo === null ? "—" : <SpecLink specNo={specNo}>{specNo}</SpecLink>),
    { priority: 2 },
  ),
  wide("Description", (j) => j.description, { priority: 3 }),
  column("Board", (j) => (j.partNo ? describePartNo(j.partNo) : null), text, { priority: 2 }),
  {
    header: "Quantity",
    cell: (j) => (j.sheets === null ? "Not counted" : amount(j.sheets, j.use === "rolls")),
    numeric: true,
    sort: (j) => j.sheets,
  },
  column("First used", (j) => j.firstUsedAt, formatDate),
];

const stockColumns: ReadonlyArray<Column<BoardLot>> = [
  {
    header: "Board",
    cell: (l) => <PartLink partId={l.partId}>{describeSheets(l)}</PartLink>,
    sort: (l) => describeSheets(l),
  },
  {
    header: "Kind",
    cell: (l) => (l.isTrim ? "Trim ($0)" : l.isRoll ? "Roll" : "Sheets"),
    sort: (l) => (l.isTrim ? "Trim" : l.isRoll ? "Roll" : "Sheets"),
  },
  {
    header: "Quantity",
    cell: (l) => amount(l.sheets, l.isRoll),
    numeric: true,
    sort: (l) => l.sheets,
  },
  column(
    "Held for",
    (l) => l.worksOrderNo,
    (woNo) => (woNo === null ? "Free" : <JobLink woNo={woNo} />),
  ),
  column("Received", (l) => l.receivedAt, formatDate),
];

const trimColumns: ReadonlyArray<Column<TrimMove>> = [
  column("When", (m) => m.createdAt, dateTime),
  {
    header: "From",
    cell: (m) =>
      m.fromWoNo !== null ? (
        <span>
          Job <JobLink woNo={m.fromWoNo} />
        </span>
      ) : m.source === "added" ? (
        "Added by hand"
      ) : (
        <span>Stock board {describePartNo(m.fromPartNo ?? "")}</span>
      ),
    sort: (m) =>
      m.fromWoNo !== null
        ? `Job ${m.fromWoNo}`
        : m.source === "added"
          ? "Added by hand"
          : `Stock board ${describePartNo(m.fromPartNo ?? "")}`,
  },
  {
    header: "Trim",
    cell: (m) => <PartLink partId={m.partId}>{describeSheets(m)}</PartLink>,
    sort: (m) => describeSheets(m),
  },
  figures("Sheets", (m) => m.quantity),
  wide("Reason", (m) => m.reason, { priority: 2 }),
];

function BoardTracePage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [typed, setTyped] = useState(search.po ?? "");
  const po = search.po?.trim() ?? "";

  return (
    <Page>
      <PageHeader
        eyebrow="Board inventory"
        title="Trace a board PO"
        description="For a recall: the jobs and customer orders that used board from a board PO, as sheets, rolls, trim or rack trim, and what of it is still in stock. Use the PO number on the supplier's load tag."
      />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={submits(() =>
            navigate({ search: { po: typed.trim() || undefined }, replace: true }),
          )}
        >
          <label className="grid gap-1.5 text-sm" htmlFor="trace-po">
            Board PO
            <Input
              id="trace-po"
              className="w-48"
              placeholder="e.g. 70012"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          <Button type="submit">
            <SearchIcon />
            Trace
          </Button>
        </form>
      </Panel>
      {po !== "" && (
        <QueryView atom={traceBoardPoAtom(po)}>
          {(trace) => (
            <>
              <Panel
                title={`Jobs that used ${poRefText(trace.poRef)}`}
                description={
                  trace.poNo !== null ? (
                    <>
                      <PurchaseOrderLink poNo={trace.poNo} /> from{" "}
                      {trace.supplierName ?? trace.supplierCode}.
                    </>
                  ) : (
                    "No PO with this number in RL One: showing trim and rack trim marked with it."
                  )
                }
              >
                <DataTable
                  rows={trace.jobs}
                  columns={jobColumns}
                  rowKey={(j) => `${j.woNo}-${j.use}-${j.partNo ?? ""}`}
                  empty="No job has used board from this PO."
                />
              </Panel>
              <Panel title="Still in stock">
                <DataTable
                  rows={trace.inStock}
                  columns={stockColumns}
                  rowKey={(l) => `${l.partId}-${l.worksOrderNo ?? ""}`}
                  empty="None of it is in stock."
                />
              </Panel>
              {trace.movedToTrim.length > 0 && (
                <Panel title="Moved or added to trim">
                  <DataTable rows={trace.movedToTrim} columns={trimColumns} rowKey={(m) => m.id} />
                </Panel>
              )}
            </>
          )}
        </QueryView>
      )}
    </Page>
  );
}
