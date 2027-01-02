import { type ProvinceTaxCode, type TaxPlaceKey, taxPlaceName } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { NO_CODE, useTaxCodeOptions } from "@/components/customers/code-choices";
import { type Column, DataTable } from "@/components/data-table";
import { Page } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { formatDate } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { useSave } from "@/lib/use-save";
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
  const save = useSave(saveProvinceTaxCodesMutation, [provinceTaxKey]);
  // Only the places changed here: the others follow what is saved.
  const [changes, setChanges] = useState<ReadonlyMap<TaxPlaceKey, string | null>>(new Map());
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
    if (!(await save.run({ codes: [first, ...rest] }))) return;
    setChanges(new Map());
    toast.success("Tax codes saved");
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
          <Choice
            value={value ?? NO_CODE}
            onChange={(v) =>
              setChanges((prev) => new Map(prev).set(r.place, v === NO_CODE ? null : v))
            }
            options={[
              [NO_CODE, "Not set: warn and use the customer's"],
              ...options.map((o) => [o.value, o.label] as const),
              value !== null && !options.some((o) => o.value === value) && [value, label(value)],
            ]}
            disabled={save.busy}
            aria-label={`Tax code for ${taxPlaceName(r.place)}`}
            className="w-full max-w-72"
          />
        );
      },
    },
    {
      header: "Last changed",
      cell: (r) =>
        r.updatedBy === null ? "—" : `${formatDate(new Date(r.updatedAt))} · ${r.updatedBy}`,
      priority: "phone",
    },
  ];

  return (
    <div className="grid gap-4">
      <DataTable rows={rows} rowKey={(r) => r.place} columns={columns} />
      <Refusal message={save.error} />
      {canEdit && (
        <div className="flex gap-2">
          <Button onClick={() => void onSave()} disabled={save.busy || changed.length === 0}>
            {save.busy ? "Saving…" : "Save"}
          </Button>
          {changed.length > 0 && (
            <Button variant="outline" disabled={save.busy} onClick={() => setChanges(new Map())}>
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
