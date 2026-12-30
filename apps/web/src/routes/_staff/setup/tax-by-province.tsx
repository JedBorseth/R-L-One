import { useAtomSet } from "@effect/atom-react";
import { type ProvinceTaxCode, type TaxPlaceKey, taxPlaceName } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { NO_CODE, useTaxCodeOptions } from "@/components/customers/code-choices";
import { type Column, DataTable } from "@/components/data-table";
import { Page } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FormAlert } from "@/components/stock/form-alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { provinceTaxCodesAtom, provinceTaxKey, saveProvinceTaxCodesMutation } from "@/rpc/setup";

export const Route = createFileRoute("/_staff/setup/tax-by-province")({
  component: TaxByProvincePage,
});

/**
 * Setup > Tax by province (docs/departures.md, "Tax codes come from a table by province"): the
 * tax code goods delivered to each province take when the address has no code of its own.
 */
function TaxByProvincePage() {
  return (
    <Page
      title="Tax by province"
      history="provinceTax"
      description="The tax code for goods delivered to another province than the customer is billed in. An address with its own tax code keeps it, and a customer at a 0% code keeps that within its own country."
    >
      <QueryView atom={provinceTaxCodesAtom}>{(rows) => <ProvinceTable rows={rows} />}</QueryView>
    </Page>
  );
}

function ProvinceTable({ rows }: { readonly rows: ReadonlyArray<ProvinceTaxCode> }) {
  const canEdit = useAccess().canCall("saveProvinceTaxCodes");
  const { options, loaded } = useTaxCodeOptions();
  const save = useAtomSet(saveProvinceTaxCodesMutation, { mode: "promiseExit" });
  // Only the places changed here: the others follow what is saved.
  const [changes, setChanges] = useState<ReadonlyMap<TaxPlaceKey, string | null>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = rows.flatMap((r) => {
    const next = changes.get(r.place);
    return next === undefined || next === r.taxCode ? [] : [{ place: r.place, taxCode: next }];
  });
  useHoldLiveUpdates(changed.length > 0);
  useReportEditing(changed.length > 0);

  const label = (code: string) =>
    options.find((o) => o.value === code)?.label ?? (loaded ? `${code} (retired)` : code);

  const onSave = async () => {
    const [first, ...rest] = changed;
    if (first === undefined) return;
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: { codes: [first, ...rest] },
      reactivityKeys: [provinceTaxKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      setChanges(new Map());
      toast.success("Tax codes saved");
    } else setError(describeExit(exit));
  };

  const columns: ReadonlyArray<Column<ProvinceTaxCode>> = [
    { header: "Delivered to", cell: (r) => taxPlaceName(r.place) },
    {
      header: "Tax code",
      cell: (r) => {
        const next = changes.get(r.place);
        const value = next === undefined ? r.taxCode : next;
        if (!canEdit) {
          return value === null ? (
            <span className="text-muted-foreground">Not set</span>
          ) : (
            label(value)
          );
        }
        return (
          <Select
            value={value ?? NO_CODE}
            disabled={busy}
            onValueChange={(v) =>
              setChanges((prev) => new Map(prev).set(r.place, v === NO_CODE ? null : v))
            }
          >
            <SelectTrigger
              aria-label={`Tax code for ${taxPlaceName(r.place)}`}
              className="w-full max-w-72"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CODE}>Not set: warn and use the customer's</SelectItem>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
              {value !== null && !options.some((o) => o.value === value) && (
                <SelectItem value={value}>{label(value)}</SelectItem>
              )}
            </SelectContent>
          </Select>
        );
      },
    },
    {
      header: "Last changed",
      cell: (r) =>
        r.updatedBy === null ? "—" : `${formatDate(new Date(r.updatedAt))} · ${r.updatedBy}`,
      priority: 3,
    },
  ];

  return (
    <div className="grid gap-4">
      <DataTable rows={rows} rowKey={(r) => r.place} columns={columns} />
      <FormAlert message={error} />
      {canEdit && (
        <div className="flex gap-2">
          <Button onClick={() => void onSave()} disabled={busy || changed.length === 0}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {changed.length > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => setChanges(new Map())}>
              Discard
            </Button>
          )}
        </div>
      )}
      <p className="text-muted-foreground max-w-prose text-sm">
        A change applies to invoices raised from now on. Pending invoices keep the code they were
        raised with, and say so when it is no longer the one here.
      </p>
    </div>
  );
}
