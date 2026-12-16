import { useAtomSet } from "@effect/atom-react";
import type { IsoDate, SupplierRequest } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { SpecLink, SupplierLink } from "@/components/links";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, qty } from "@/lib/format";
import { boolean, searchParams, string } from "@/lib/search-params";
import {
  createSupplierRequestAtom,
  supplierRequestsAtom,
  supplierRequestsKey,
} from "@/rpc/purchasing";

/**
 * Supplier quote requests (OrderlineBOX Supplier Requests, `PCKp023`): asking a supplier to
 * price an item at some quantities. Open requests (not sent, or waiting on the reply) first;
 * each opens to its printable request, where it is marked sent and the reply entered.
 */

const requestsSearch = searchParams({ supplier: string, closed: boolean });

export const Route = createFileRoute("/_staff/purchasing/supplier-requests/")({
  validateSearch: requestsSearch,
  component: SupplierRequestsPage,
});

const columns: ReadonlyArray<Column<SupplierRequest>> = [
  {
    header: "Request",
    cell: (r) => (
      <Link
        to="/purchasing/supplier-requests/$requestNo"
        params={{ requestNo: String(r.requestNo) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {r.requestNo}
      </Link>
    ),
  },
  { header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
  {
    header: "Supplier",
    cell: (r) => (
      <span>
        <SupplierLink code={r.supplierCode} />{" "}
        <span className="text-muted-foreground">{r.supplierName}</span>
      </span>
    ),
  },
  {
    header: "Item",
    cell: (r) => (
      <span>
        {r.specNo && (
          <>
            <SpecLink specNo={r.specNo} />{" "}
          </>
        )}
        <span className="text-muted-foreground">{r.description}</span>
      </span>
    ),
    className: "max-w-xs truncate",
  },
  {
    header: "Quantities",
    cell: (r) => r.breaks.map((b) => qty(b.quantity)).join(" / "),
  },
  { header: "Reply by", cell: (r) => date(r.replyBy) },
  { header: "Sent", cell: (r) => (r.sentAt ? date(r.sentAt.toISOString().slice(0, 10)) : "—") },
];

function SupplierRequestsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const [creating, setCreating] = useState(false);
  const atom = supplierRequestsAtom({
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(search.closed ? { includeClosed: true } : {}),
  });
  return (
    <Page>
      <PageHeader
        title="Supplier quote requests"
        description="Ask a supplier to price an item at the quantities you need: print or copy the request, record how it went, and enter the prices that come back."
        actions={
          canCall("createSupplierRequest") && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon />
              New request
            </Button>
          )
        }
      />
      <Panel title="Requests">
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-72 gap-1.5">
              <Label htmlFor="requests-supplier">Supplier</Label>
              <SupplierSelect
                id="requests-supplier"
                value={search.supplier ?? ""}
                anyLabel="Every supplier"
                onChange={(code) =>
                  navigate({
                    search: (prev) => ({ ...prev, supplier: code || undefined }),
                    replace: true,
                  })
                }
              />
            </div>
            <CheckboxFilter
              label="Include replied and cancelled"
              checked={search.closed === true}
              onChange={(checked) =>
                navigate({
                  search: (prev) => ({ ...prev, closed: checked || undefined }),
                  replace: true,
                })
              }
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(r) => r.requestNo}
                linkRows
                limit={500}
                empty="No open quote requests."
              />
            )}
          </QueryView>
        </div>
      </Panel>
      {creating && <NewRequestDialog onClose={() => setCreating(false)} />}
    </Page>
  );
}

/** Up to eight quantities, as typed. */
const MAX_BREAKS = 8;

function NewRequestDialog({ onClose }: { readonly onClose: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  const create = useAtomSet(createSupplierRequestAtom, { mode: "promiseExit" });
  const [supplierCode, setSupplierCode] = useState("");
  const [specNo, setSpecNo] = useState("");
  const [description, setDescription] = useState("");
  const [quantities, setQuantities] = useState("");
  const [replyBy, setReplyBy] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const breaks = quantities
    .split(/[\s,/]+/)
    .map((q) => Number(q.replace(/[^\d.]/g, "")))
    .filter((q) => Number.isFinite(q) && q > 0);
  const submit = async () => {
    if (!supplierCode) return setError("Choose the supplier.");
    if (breaks.length === 0) return setError("Enter at least one quantity.");
    if (breaks.length > MAX_BREAKS) return setError(`Enter at most ${MAX_BREAKS} quantities.`);
    if (!specNo.trim() && !description.trim()) return setError("Say what is to be priced.");
    setBusy(true);
    setError(null);
    const exit = await create({
      payload: {
        supplierCode,
        breaks: breaks.map((quantity) => ({ quantity })),
        ...(specNo.trim() ? { specNo: specNo.trim().toUpperCase() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(replyBy ? { replyBy: replyBy as IsoDate } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: [supplierRequestsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Request ${exit.value.requestNo} made`);
      onClose();
      void navigate({
        to: "/purchasing/supplier-requests/$requestNo",
        params: { requestNo: String(exit.value.requestNo) },
      });
      return;
    }
    setError(describeExit(exit));
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New quote request</DialogTitle>
          <DialogDescription>
            What the supplier is to price, and at which quantities.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-supplier`}>Supplier</Label>
            <SupplierSelect id={`${id}-supplier`} value={supplierCode} onChange={setSupplierCode} />
          </div>
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-spec`}>Item number</Label>
              <Input
                id={`${id}-spec`}
                placeholder="Optional"
                value={specNo}
                onChange={(e) => setSpecNo(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-description`}>Description</Label>
              <Input
                id={`${id}-description`}
                placeholder="The item's own, if left blank"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-quantities`}>Quantities</Label>
              <Input
                id={`${id}-quantities`}
                placeholder="1000, 5000, 10000"
                value={quantities}
                onChange={(e) => setQuantities(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-reply`}>Reply by</Label>
              <Input
                id={`${id}-reply`}
                type="date"
                value={replyBy}
                onChange={(e) => setReplyBy(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-notes`}>Notes for the supplier</Label>
            <Textarea
              id={`${id}-notes`}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          {error && (
            <p
              role="alert"
              className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Make request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
