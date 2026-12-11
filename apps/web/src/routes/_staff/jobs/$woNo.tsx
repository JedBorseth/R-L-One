import type {
  JobOperation,
  JobReceipt,
  MaterialIssue,
  ProductionBooking,
  WorksOrderPallet,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, OrderLink, PartLink, SpecLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, dateTime, money, price, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/jobs/$woNo")({ component: WorksOrderPage });

const hours = (value: number) => qty(value);

const receiptColumns: ReadonlyArray<Column<JobReceipt>> = [
  { header: "Received", cell: (r) => dateTime(r.receivedAt) },
  { header: "Quantity", cell: (r) => qty(r.quantity), numeric: true },
  { header: "Unit cost", cell: (r) => price(r.unitCost), numeric: true },
  { header: "Pallets", cell: (r) => r.palletIds.map((id) => `#${id}`).join(", ") || "—" },
  { header: "Notes", cell: (r) => text(r.notes) },
];

const operationColumns: ReadonlyArray<Column<JobOperation>> = [
  { header: "Seq", cell: (o) => o.seq, numeric: true },
  { header: "Machine", cell: (o) => o.machineCode },
  { header: "Op", cell: (o) => text(o.operationCode) },
  { header: "Planned qty", cell: (o) => qty(o.plannedQty), numeric: true },
  { header: "Planned on", cell: (o) => date(o.plannedOn) },
  { header: "Run order", cell: (o) => o.sequenceOnDay ?? "—", numeric: true },
  { header: "Locked", cell: (o) => (o.dateLocked ? "Yes" : "") },
  { header: "Booked", cell: (o) => qty(o.bookedQty), numeric: true },
  { header: "Scrap", cell: (o) => qty(o.scrappedQty), numeric: true },
  { header: "Remaining", cell: (o) => qty(o.remainingQty), numeric: true },
  { header: "Setup h", cell: (o) => hours(o.setupHours), numeric: true },
  { header: "Run h", cell: (o) => hours(o.runHours), numeric: true },
  { header: "Down h", cell: (o) => hours(o.downHours), numeric: true },
  { header: "Est. h left", cell: (o) => hours(o.estimatedHours), numeric: true },
  { header: "Completed", cell: (o) => dateTime(o.completedAt) },
];

const bookingColumns: ReadonlyArray<Column<ProductionBooking>> = [
  { header: "Booked at", cell: (b) => dateTime(b.bookedAt) },
  { header: "Seq / machine", cell: (b) => `${b.seq} ${b.machineCode}` },
  { header: "Good", cell: (b) => qty(b.goodQty), numeric: true },
  { header: "Scrap", cell: (b) => qty(b.scrapQty), numeric: true },
  {
    header: "Hours (setup / run / down)",
    cell: (b) => `${hours(b.setupHours)} / ${hours(b.runHours)} / ${hours(b.downHours)}`,
    numeric: true,
  },
  { header: "Operator", cell: (b) => text(b.operatorCode) },
  { header: "Reason", cell: (b) => text(b.reasonCode) },
  { header: "Corrects", cell: (b) => (b.correctsId ? `#${b.correctsId}` : "") },
  { header: "Notes", cell: (b) => text(b.notes), className: "max-w-xs whitespace-normal" },
];

const issueColumns: ReadonlyArray<Column<MaterialIssue>> = [
  { header: "Part", cell: (i) => <PartLink partId={i.partId}>{i.partNo}</PartLink> },
  { header: "Pallet", cell: (i) => `#${i.palletId}` },
  { header: "Qty", cell: (i) => qty(i.quantity), numeric: true },
  { header: "Unit cost", cell: (i) => price(i.unitCost), numeric: true },
  { header: "Issued at", cell: (i) => dateTime(i.issuedAt) },
  {
    header: "Returnable",
    cell: (i) => (i.reversalOf ? "—" : qty(i.returnableQty)),
    numeric: true,
  },
  { header: "Return of", cell: (i) => (i.reversalOf ? `#${i.reversalOf}` : "") },
];

const palletColumns: ReadonlyArray<Column<WorksOrderPallet>> = [
  { header: "Pallet", cell: (p) => `#${p.palletId}` },
  { header: "Part", cell: (p) => <span className="font-mono text-xs">{p.partNo}</span> },
  { header: "Produced", cell: (p) => qty(p.producedQty), numeric: true },
  { header: "On pallet now", cell: (p) => qty(p.quantity), numeric: true },
  { header: "Location", cell: (p) => text(p.locationCode) },
  { header: "Pallet type", cell: (p) => text(p.palletTypeCode) },
  { header: "Created", cell: (p) => dateTime(p.createdAt) },
];

function WorksOrderPage() {
  const { woNo } = Route.useParams();
  const number = Number(woNo);
  if (!Number.isInteger(number) || number <= 0) {
    return (
      <Page title="Works order">
        <ErrorMessage message={`"${woNo}" is not a works order number.`} />
      </Page>
    );
  }
  const atom = RlOneClient.query("getWorksOrder", { woNo: number });

  return (
    <QueryView atom={atom}>
      {(job) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Works order {job.woNo}
              <StatusBadge status={job.status} />
            </span>
          }
          description={job.description || "Job status (PCKt024)."}
        >
          <Section title="Job">
            <DetailList
              items={[
                [
                  "Customer",
                  job.customerCode ? (
                    <CustomerLink code={job.customerCode}>
                      {job.customerName ?? job.customerCode}
                    </CustomerLink>
                  ) : (
                    "—"
                  ),
                ],
                [
                  "Order line",
                  job.orderNo == null ? (
                    "Stock job"
                  ) : (
                    <OrderLink orderNo={job.orderNo}>
                      {job.orderNo}/{job.lineNo}
                    </OrderLink>
                  ),
                ],
                ["Part", <PartLink partId={job.partId}>{job.partNo}</PartLink>],
                [
                  "Spec",
                  job.specNo ? <SpecLink specNo={job.specNo} versionNo={job.versionNo} /> : "—",
                ],
                ["Quantity", qty(job.quantity)],
                ["Material issued", qty(job.issuedQty)],
                ["Booked to stock", qty(job.bookedToStockQty)],
                ["Due", date(job.dueOn)],
                ["Planned", date(job.plannedOn)],
                ["Next machine", text(job.nextMachineCode)],
                [
                  "Job sheet printed",
                  job.jobSheetPrintedAt ? dateTime(job.jobSheetPrintedAt) : "No",
                ],
                ["Completed", dateTime(job.completedAt)],
                ["Created", dateTime(job.createdAt)],
                ["Job notes", text(job.jobNotes)],
                ["Special requirements", text(job.specialRequirements)],
              ]}
            />
          </Section>
          <Section title="Operations" description="The job's routing: its machine steps in order.">
            <DataTable
              rows={job.operations}
              columns={operationColumns}
              rowKey={(o) => o.id}
              empty="No operations."
            />
          </Section>
          <Section title="Bookings">
            <DataTable
              rows={job.bookings}
              columns={bookingColumns}
              rowKey={(b) => b.id}
              empty="Nothing booked yet."
            />
          </Section>
          <Section
            title="Material issued"
            description={`Value issued: ${money(
              job.materialIssues.reduce((sum, i) => sum + i.quantity * i.unitCost, 0),
            )}`}
          >
            <DataTable
              rows={job.materialIssues}
              columns={issueColumns}
              rowKey={(i) => i.id}
              empty="No material issued."
            />
          </Section>
          <Section
            title="Stock received"
            description="Finished stock booked to stock from the job."
          >
            <DataTable
              rows={job.receipts}
              columns={receiptColumns}
              rowKey={(r) => r.id}
              empty="No finished stock received yet."
            />
          </Section>
          <Section title="Pallets produced">
            <DataTable
              rows={job.pallets}
              columns={palletColumns}
              rowKey={(p) => p.palletId}
              empty="No finished stock booked yet."
            />
          </Section>
          <ReadOnlyNote />
        </Page>
      )}
    </QueryView>
  );
}
