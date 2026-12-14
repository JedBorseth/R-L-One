import type { StockMovement, StockPallet, StockPartDetail } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeftRightIcon, LinkIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, JobLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { AllocatePalletDialog } from "@/components/stock/allocate-pallet-dialog";
import { PartFormDialog } from "@/components/stock/part-form-dialog";
import { TransferStockDialog } from "@/components/stock/transfer-stock-dialog";
import { Button } from "@/components/ui/button";
import { dateTime, inches, label, money, price, qty, text } from "@/lib/format";
import { partDetailAtom, partMovementsAtom } from "@/rpc/stock";

export const Route = createFileRoute("/_staff/stock/$partId")({ component: PartPage });

const palletColumns: ReadonlyArray<Column<StockPallet>> = [
  { header: "Pallet", cell: (p) => <span className="font-mono">{p.id}</span> },
  { header: "Location", cell: (p) => text(p.locationCode) },
  { header: "Type", cell: (p) => text(p.palletTypeCode) },
  { header: "Reference", cell: (p) => text(p.reference) },
  { header: "Quantity", cell: (p) => qty(p.quantity), numeric: true },
  { header: "Unit cost", cell: (p) => price(p.unitCost), numeric: true },
  { header: "Job", cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free") },
  { header: "Created", cell: (p) => dateTime(p.createdAt) },
];

const movementColumns: ReadonlyArray<Column<StockMovement>> = [
  { header: "When", cell: (m) => dateTime(m.occurredAt) },
  { header: "Pallet", cell: (m) => <span className="font-mono">{m.palletId}</span> },
  { header: "Type", cell: (m) => label(m.type) },
  {
    header: "Quantity",
    cell: (m) => (m.quantityDelta > 0 ? `+${qty(m.quantityDelta)}` : qty(m.quantityDelta)),
    numeric: true,
  },
  { header: "Reference", cell: (m) => text(m.reference) },
  { header: "Reason", cell: (m) => text([m.reasonCode, m.reasonText].filter(Boolean).join(" — ")) },
  { header: "Stock after", cell: (m) => qty(m.stockAfter), numeric: true },
];

function PartPage() {
  const { partId } = Route.useParams();
  const id = Number(partId);
  if (!Number.isInteger(id) || id <= 0) {
    return (
      <Page title="Part">
        <ErrorMessage message={"That part doesn't exist."} />
      </Page>
    );
  }
  return <PartDetail id={id} />;
}

function PartDetail({ id }: { id: number }) {
  const atom = partDetailAtom(id);
  const movementsAtom = partMovementsAtom(id, 50);

  return (
    <QueryView
      atom={atom}
      loading={
        <DetailPageSkeleton
          title={
            <span className="flex flex-wrap items-center gap-2">
              Part <span className="font-mono">#{id}</span>
            </span>
          }
        />
      }
    >
      {(part) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono">{part.partNo}</span>
              <span className="text-muted-foreground text-base font-normal">
                {label(part.kind)}
              </span>
              {!part.active && <StatusBadge status="inactive" />}
            </span>
          }
          description={part.description || undefined}
          actions={<PartActions part={part} />}
        >
          <Section title="Stock">
            <DetailList
              items={[
                ["Physical", qty(part.physical)],
                ["Allocated to jobs", qty(part.allocated)],
                ["Free", qty(part.free)],
                ["On order", qty(part.onOrder)],
                ["Minimum", qty(part.minStock)],
                ["Re-order level", qty(part.reorderLevel)],
              ]}
            />
          </Section>
          <Section title="Part">
            <DetailList
              items={[
                ["Customer", part.customerCode ? <CustomerLink code={part.customerCode} /> : "—"],
                ["Grade", text(part.grade)],
                [
                  "Sheet size",
                  part.deckle16ths != null && part.chop16ths != null
                    ? `${inches(part.deckle16ths)} × ${inches(part.chop16ths)}`
                    : "—",
                ],
                ["Sheet area", part.sheetFt2 == null ? "—" : `${qty(part.sheetFt2)} ft²`],
                ["Unit", part.unitCode],
                ["Stock board", part.isStockBoard ? "Yes" : "No"],
                ["Sheet cost", money(part.sheetCost)],
                ["Added", dateTime(part.createdAt)],
              ]}
            />
          </Section>
          <Section
            title="Open pallets"
            actions={
              <Link
                to="/stock/pallets"
                search={{ part: part.id }}
                className="text-primary text-sm underline-offset-4 hover:underline"
              >
                All pallets of this part
              </Link>
            }
          >
            <DataTable
              rows={part.pallets}
              columns={palletColumns}
              rowKey={(p) => p.id}
              empty="No stock on pallets."
            />
          </Section>
          <Section
            title="Recent movements"
            actions={
              <Link
                to="/stock/movements"
                search={{ part: part.id }}
                className="text-primary text-sm underline-offset-4 hover:underline"
              >
                Full stock audit
              </Link>
            }
          >
            <QueryView atom={movementsAtom}>
              {(rows) => (
                <DataTable
                  rows={rows}
                  columns={movementColumns}
                  rowKey={(m) => m.id}
                  limit={50}
                  empty="No movements."
                />
              )}
            </QueryView>
          </Section>
        </Page>
      )}
    </QueryView>
  );
}

/** Transfer, allocate and edit, with their dialogs. */
function PartActions({ part }: { readonly part: StockPartDetail }) {
  const [open, setOpen] = useState<"transfer" | "allocate" | "edit" | null>(null);
  const close = (isOpen: boolean) => !isOpen && setOpen(null);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen("transfer")} disabled={part.free <= 0}>
        <ArrowLeftRightIcon />
        Transfer
      </Button>
      <Button
        variant="outline"
        onClick={() => setOpen("allocate")}
        disabled={part.pallets.length === 0}
      >
        <LinkIcon />
        Allocate
      </Button>
      <Button variant="outline" onClick={() => setOpen("edit")}>
        <PencilIcon />
        Edit part
      </Button>
      <TransferStockDialog part={open === "transfer" ? part : null} onOpenChange={close} />
      <AllocatePalletDialog part={open === "allocate" ? part : null} onOpenChange={close} />
      <PartFormDialog mode={open === "edit" ? { kind: "edit", part } : null} onOpenChange={close} />
    </>
  );
}
