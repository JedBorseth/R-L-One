import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { OutsideProcessContract } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type FormEvent, useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useCadRates, useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { unitWord } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  contractsKey,
  deleteContractAtom,
  outsideProcessContractsAtom,
  upsertContractAtom,
} from "@/rpc/outwork";
import { suppliersAtom } from "@/rpc/suppliers";
import { keys, RlOneClient } from "@/rpc-client";

const processesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "outside_process" },
  { reactivityKeys: [keys.referenceCodes] },
);
const unitsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "unit" },
  { reactivityKeys: [keys.referenceCodes] },
);

interface Draft {
  processCode: string;
  supplierCode: string;
  cost: string;
  unitCode: string;
  preferred: boolean;
  blanketPo: string;
}

const emptyDraft: Draft = {
  processCode: "",
  supplierCode: "",
  cost: "",
  unitCode: "EAC",
  preferred: false,
  blanketPo: "",
};

/**
 * Which suppliers do each outside process, at what cost per unit (OrderlineBOX `WIPm007l`).
 * The preferred supplier's contract fills in a new outwork purchase order.
 */
export function OutsideProcessContracts() {
  const { canCall } = useAccess();
  const canEdit = canCall("upsertOutsideProcessContract");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const { buying } = useCadRates();
  const remove = useAtomSet(deleteContractAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const edit = (c: OutsideProcessContract) =>
    setDraft({
      processCode: c.processCode,
      supplierCode: c.supplierCode,
      cost: c.cost === null ? "" : String(c.cost),
      unitCode: c.unitCode,
      preferred: c.preferred,
      blanketPo: c.blanketPo,
    });

  const columns: ReadonlyArray<Column<OutsideProcessContract>> = [
    {
      header: "Process",
      cell: (c) => <span className="font-mono">{c.processCode}</span>,
      sort: (c) => c.processCode,
    },
    {
      header: "Supplier",
      cell: (c) => (
        <OneLine text={c.supplierName}>
          <SupplierLink code={c.supplierCode}>{c.supplierName}</SupplierLink>
        </OneLine>
      ),
      sort: (c) => c.supplierName,
    },
    {
      header: "Code",
      cell: (c) => <span className="font-mono">{c.supplierCode}</span>,
      sort: (c) => c.supplierCode,
      priority: 3,
    },
    {
      header: "Cost",
      numeric: true,
      cell: (c) =>
        c.cost === null ? "—" : `${formatMoneyIn(c.cost, buying(c))} per ${unitWord(c.unitCode)}`,
    },
    { header: "Blanket PO", cell: (c) => c.blanketPo || "—", sort: (c) => c.blanketPo },
    {
      header: "Preferred",
      cell: (c) => (c.preferred ? <StatusBadge tone="brand">Preferred</StatusBadge> : "—"),
      sort: (c) => (c.preferred ? 0 : 1),
    },
    ...(canEdit
      ? [
          {
            header: "",
            cell: (c: OutsideProcessContract) => (
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => edit(c)}>
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${c.supplierCode} from ${c.processCode}`}
                  onClick={async () => {
                    setError(null);
                    const exit = await remove({
                      payload: { processCode: c.processCode, supplierCode: c.supplierCode },
                      reactivityKeys: [contractsKey],
                    });
                    setError(describeExit(exit));
                  }}
                >
                  Remove
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <Section
      title="Supplier contracts"
      description="Who does each outside process and at what cost. The preferred supplier fills in a new outwork purchase order."
    >
      {canEdit && <ContractForm draft={draft} setDraft={setDraft} />}
      {error && <ErrorMessage message={error} />}
      <QueryView atom={outsideProcessContractsAtom}>
        {(contracts) => (
          <DataTable
            rows={contracts}
            columns={columns}
            rowKey={(c) => `${c.processCode}/${c.supplierCode}`}
            onRowClick={canEdit ? edit : undefined}
            empty="No supplier contracts yet."
          />
        )}
      </QueryView>
    </Section>
  );
}

function ContractForm({
  draft,
  setDraft,
}: {
  readonly draft: Draft;
  readonly setDraft: (draft: Draft) => void;
}) {
  const upsert = useAtomSet(upsertContractAtom, { mode: "promiseExit" });
  const processes = AsyncResult.getOrElse(useAtomValue(processesAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(unitsAtom), () => []);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => [])
    .filter((s) => !s.inactive)
    .sort((a, b) => a.name.localeCompare(b.name));
  const [error, setError] = useState<string | null>(null);
  const costIn = useSupplierCurrency(draft.supplierCode);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(null);
    if (!draft.processCode) return setError("Choose the process.");
    if (!draft.supplierCode) return setError("Choose the supplier.");
    const cost = Number(draft.cost.trim());
    if (draft.cost.trim() === "" || !Number.isFinite(cost) || cost < 0) {
      return setError("Enter the cost per unit.");
    }
    setError(null);
    setPending(true);
    const exit = await upsert({
      payload: {
        processCode: draft.processCode,
        supplierCode: draft.supplierCode,
        cost,
        unitCode: draft.unitCode,
        preferred: draft.preferred,
        blanketPo: draft.blanketPo.trim(),
      },
      reactivityKeys: [contractsKey],
    });
    setPending(false);
    const message = describeExit(exit);
    if (message) return setError(message);
    setSaved(`Saved ${draft.supplierCode} for ${draft.processCode}.`);
    setDraft(emptyDraft);
  };

  return (
    <form onSubmit={submit} className="mb-4 grid gap-3">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="grid gap-2 sm:w-48">
          <Label htmlFor="contract-process">Process</Label>
          <Select value={draft.processCode} onValueChange={(processCode) => set({ processCode })}>
            <SelectTrigger id="contract-process" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {processes.map((p) => (
                <SelectItem key={p.code} value={p.code}>
                  {p.description ? `${p.code} · ${p.description}` : p.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2 sm:w-64">
          <Label htmlFor="contract-supplier">Supplier</Label>
          <Select
            value={draft.supplierCode}
            onValueChange={(supplierCode) => set({ supplierCode })}
          >
            <SelectTrigger id="contract-supplier" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {suppliers.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className={cn("grid gap-2", costIn.currencyCode === "CAD" ? "sm:w-28" : "sm:w-60")}>
          <Label htmlFor="contract-cost">Cost</Label>
          <PriceInput
            twin={cadTwin(costIn)}
            id="contract-cost"
            inputMode="decimal"
            value={draft.cost}
            onChange={(e) => set({ cost: e.target.value })}
          />
        </div>
        <div className="grid gap-2 sm:w-40">
          <Label htmlFor="contract-unit">Per</Label>
          <Select value={draft.unitCode} onValueChange={(unitCode) => set({ unitCode })}>
            <SelectTrigger id="contract-unit" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {units.map((u) => (
                <SelectItem key={u.code} value={u.code}>
                  {u.description ? `${u.code} · ${u.description}` : u.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2 sm:w-36">
          <Label htmlFor="contract-blanket">Blanket PO</Label>
          <Input
            id="contract-blanket"
            value={draft.blanketPo}
            onChange={(e) => set({ blanketPo: e.target.value })}
          />
        </div>
        <div className="flex items-center gap-2 sm:pb-2">
          <Checkbox
            id="contract-preferred"
            checked={draft.preferred}
            onCheckedChange={(next) => set({ preferred: next === true })}
          />
          <Label htmlFor="contract-preferred">Preferred</Label>
        </div>
        <Button type="submit" disabled={pending}>
          Save contract
        </Button>
        {(draft.processCode || draft.supplierCode) && (
          <Button type="button" variant="ghost" onClick={() => setDraft(emptyDraft)}>
            Clear
          </Button>
        )}
      </div>
      {error && <ErrorMessage message={error} />}
      {saved && <p className="text-muted-foreground text-sm">{saved}</p>}
    </form>
  );
}
