import { useAtomSet } from "@effect/atom-react";
import type { Code, Stocktake, StocktakeScope } from "@rl-one/domain";
import { stocktakeScopes, stocktakeStatuses } from "@rl-one/domain/literals";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ClipboardCheckIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { accountCode, LocationFilter } from "@/components/report/stock-filters";
import { StatusBadge } from "@/components/status-badge";
import { FormAlert } from "@/components/stock/form-alert";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { scopeLabels } from "@/components/stock/stocktake";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { dateTime, money, qty } from "@/lib/format";
import { literal, searchParams } from "@/lib/search-params";
import { createStocktakeAtom, stocktakeKey, stocktakesAtom } from "@/rpc/stocktakes";

const stocktakesSearch = searchParams({ status: literal(stocktakeStatuses) });

export const Route = createFileRoute("/_staff/stock/stocktakes/")({
  validateSearch: stocktakesSearch,
  component: StocktakesPage,
});

/** Without `costs.view` the server sends zero values, so their column is left out. */
const columnsFor = (showCosts: boolean): ReadonlyArray<Column<Stocktake>> => [
  {
    header: "No.",
    cell: (s) => (
      <Link
        to="/stock/stocktakes/$stocktakeId"
        params={{ stocktakeId: String(s.id) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {s.id}
      </Link>
    ),
  },
  { header: "Description", cell: (s) => s.description },
  { header: "Counts", cell: (s) => scopeLabels[s.scope] },
  { header: "Location", cell: (s) => s.locationCode ?? "All" },
  { header: "Customer", cell: (s) => s.customerCode ?? "All" },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  { header: "Frozen", cell: (s) => dateTime(s.frozenAt) },
  {
    header: "Counted",
    cell: (s) => `${qty(s.countedLines)} of ${qty(s.lineCount)}`,
    numeric: true,
  },
  { header: "Variances", cell: (s) => qty(s.varianceLines), numeric: true },
  ...(showCosts
    ? [
        {
          header: "Variance value",
          cell: (s: Stocktake) => money(s.varianceValue),
          numeric: true,
        },
      ]
    : []),
  { header: "Posted", cell: (s) => dateTime(s.postedAt) },
];

function StocktakesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [creating, setCreating] = useState(false);
  const { can, canCall } = useAccess();

  return (
    <Page
      title="Stocktakes"
      description="Freeze a count list, count on phones and tablets, then post the differences in one step."
      actions={
        canCall("createStocktake") && (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New stocktake
          </Button>
        )
      }
    >
      <FilterBar>
        <SelectFilter
          label="Status"
          value={search.status}
          options={stocktakeStatuses}
          onChange={(value) =>
            navigate({ search: (prev) => ({ ...prev, status: value }), replace: true })
          }
        />
      </FilterBar>
      <Section title="Stocktakes">
        <QueryView atom={stocktakesAtom(search.status)}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={columnsFor(can("costs.view"))}
              rowKey={(s) => s.id}
              empty="No stocktakes yet. Start one to freeze a count list."
            />
          )}
        </QueryView>
      </Section>
      <NewStocktakeDialog open={creating} onOpenChange={setCreating} />
    </Page>
  );
}

function NewStocktakeDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const create = useAtomSet(createStocktakeAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [scope, setScope] = useState<StocktakeScope>("finished");
  const [location, setLocation] = useState<string | undefined>(undefined);
  const [customer, setCustomer] = useState<string | undefined>(undefined);
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    const customerCode = scope === "material" ? undefined : accountCode(customer);
    if (customer && scope !== "material" && !customerCode) {
      setError("A customer account code is letters and digits only.");
      return;
    }
    setSaving(true);
    const exit = await create({
      payload: {
        scope,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(location ? { locationCode: location as typeof Code.Type } : {}),
        ...(customerCode ? { customerCode: customerCode as never } : {}),
      },
      reactivityKeys: [stocktakeKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Stocktake ${exit.value.id} frozen`, {
        description: `${qty(exit.value.lineCount)} lines to count.`,
      });
      onOpenChange(false);
      void navigate({
        to: "/stock/stocktakes/$stocktakeId",
        params: { stocktakeId: String(exit.value.id) },
      });
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>New stocktake</DialogTitle>
            <DialogDescription>
              Freezes the book stock of every part in scope, per location, as the count list. Avoid
              moving that stock until the count is posted.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label>Count</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              value={scope}
              onValueChange={(value) => {
                if ((stocktakeScopes as ReadonlyArray<string>).includes(value)) {
                  setScope(value as StocktakeScope);
                }
              }}
            >
              {stocktakeScopes.map((value) => (
                <ToggleGroupItem key={value} value={value} className="flex-1">
                  {scopeLabels[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="flex flex-wrap gap-3">
            <LocationFilter value={location} onChange={setLocation} />
            {scope !== "material" && (
              <div className="grid gap-1.5">
                <Label htmlFor="stocktake-customer">Customer</Label>
                <Input
                  id="stocktake-customer"
                  className="w-40"
                  placeholder="All customers"
                  value={customer ?? ""}
                  onChange={(event) =>
                    setCustomer(event.target.value.trim().toUpperCase() || undefined)
                  }
                />
              </div>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="stocktake-description">Description</Label>
            <Input
              id="stocktake-description"
              value={description}
              placeholder={`${scopeLabels[scope]} stocktake`}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <FormAlert message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <ClipboardCheckIcon />
              Freeze count list
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
