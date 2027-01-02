import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type OutsideProcessContract, unitChoice, unitsOnce } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { ConfirmButton } from "@/components/confirm";
import type { Column } from "@/components/data-table";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { ErrorMessage } from "@/components/query-view";
import {
  buttonsColumn,
  column,
  LabelledInput,
  ListOf,
  mono,
  supplierColumn,
} from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { useCadRates, useSupplierCurrency } from "@/lib/cad-rates";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { perWord } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import {
  contractsKey,
  deleteContractAtom,
  outsideProcessContractsAtom,
  upsertContractAtom,
} from "@/rpc/outwork";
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
  /** The contract Edit opened, as `process/supplier`; without it a new one is being added. */
  opened?: string;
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
 * OrderlineBOX `WIPm007l`. The preferred supplier's contract fills in a new outwork purchase
 * order.
 */
export function OutsideProcessContracts() {
  const { canCall } = useAccess();
  const canEdit = canCall("upsertOutsideProcessContract");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const { buying } = useCadRates();
  const remove = useAtomSet(deleteContractAtom, { mode: "promiseExit" });
  const edit = (c: OutsideProcessContract) =>
    setDraft({
      processCode: c.processCode,
      supplierCode: c.supplierCode,
      cost: c.cost === null ? "" : String(c.cost),
      unitCode: c.unitCode,
      preferred: c.preferred,
      blanketPo: c.blanketPo,
      opened: `${c.processCode}/${c.supplierCode}`,
    });

  const columns: ReadonlyArray<Column<OutsideProcessContract>> = [
    column("Process", (c) => c.processCode, mono),
    supplierColumn,
    column("Code", (c) => c.supplierCode, mono, { priority: 3 }),
    {
      header: "Cost",
      numeric: true,
      cell: (c) =>
        c.cost === null ? "—" : `${formatMoneyIn(c.cost, buying(c))} / ${perWord(c.unitCode)}`,
    },
    column("Blanket PO", (c) => c.blanketPo),
    {
      header: "Preferred",
      cell: (c) => (c.preferred ? <StatusBadge tone="brand">Preferred</StatusBadge> : "—"),
      sort: (c) => (c.preferred ? 0 : 1),
    },
    ...buttonsColumn<OutsideProcessContract>(canEdit, (c) => (
      <>
        <Button variant="outline" size="sm" onClick={() => edit(c)}>
          Edit
        </Button>
        <ConfirmButton
          variant="ghost"
          size="sm"
          aria-label={`Remove ${c.supplierCode} from ${c.processCode}`}
          title={`Remove ${c.supplierName} from ${c.processCode}?`}
          description="Its cost and blanket PO are lost. Purchase orders already raised keep theirs."
          confirmLabel="Remove contract"
          onConfirm={() =>
            remove({
              payload: { processCode: c.processCode, supplierCode: c.supplierCode },
              reactivityKeys: [contractsKey],
            })
          }
        >
          Remove
        </ConfirmButton>
      </>
    )),
  ];

  return (
    <Section
      title="Supplier contracts"
      description="Who does each outside process and at what cost. The preferred supplier fills in a new outwork purchase order."
    >
      {canEdit && <ContractForm draft={draft} setDraft={setDraft} />}
      <ListOf
        atom={outsideProcessContractsAtom}
        columns={columns}
        rowKey={(c) => `${c.processCode}/${c.supplierCode}`}
        onEdit={canEdit && edit}
        empty="No supplier contracts yet."
      />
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
  const save = useSave(upsertContractAtom, [contractsKey]);
  const processes = AsyncResult.getOrElse(useAtomValue(processesAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(unitsAtom), () => []);
  const costIn = useSupplierCurrency(draft.supplierCode);
  const [saved, setSaved] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const submit = async () => {
    setSaved(null);
    if (!draft.processCode) return save.refuse("Choose the process.");
    if (!draft.supplierCode) return save.refuse("Choose the supplier.");
    const cost = Number(draft.cost.trim());
    if (draft.cost.trim() === "" || !Number.isFinite(cost) || cost < 0) {
      return save.refuse("Enter the cost per unit.");
    }
    const { opened, ...contract } = draft;
    const done = await save.run({
      ...contract,
      ...(opened === `${draft.processCode}/${draft.supplierCode}` ? {} : { create: true }),
      cost,
      blanketPo: draft.blanketPo.trim(),
    });
    if (!done) return;
    setSaved(`Saved ${draft.supplierCode} for ${draft.processCode}.`);
    setDraft(emptyDraft);
  };

  return (
    <form onSubmit={submits(submit)} className="mb-4 grid gap-3">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
        <Labelled id="contract-process" label="Process" className="sm:w-48">
          <Choice
            value={draft.processCode}
            onChange={(processCode) => set({ processCode })}
            options={processes.map((p) => [
              p.code,
              p.description ? `${p.code} · ${p.description}` : p.code,
            ])}
            placeholder="Choose"
            id="contract-process"
            className="w-full"
          />
        </Labelled>
        <Labelled id="contract-supplier" label="Supplier" className="sm:w-64">
          <SupplierSelect
            id="contract-supplier"
            value={draft.supplierCode}
            onChange={(supplierCode) => set({ supplierCode })}
          />
        </Labelled>
        <Labelled
          id="contract-cost"
          label="Cost"
          className={costIn.currencyCode === "CAD" ? "sm:w-28" : "sm:w-60"}
        >
          <PriceInput
            twin={cadTwin(costIn)}
            id="contract-cost"
            inputMode="decimal"
            value={draft.cost}
            onChange={(e) => set({ cost: e.target.value })}
          />
        </Labelled>
        <Labelled id="contract-unit" label="Per" className="sm:w-40">
          <Choice
            value={draft.unitCode}
            onChange={(unitCode) => set({ unitCode })}
            options={unitsOnce(units, draft.unitCode).map((u) => [u.code, unitChoice(u)])}
            id="contract-unit"
            className="w-full"
          />
        </Labelled>
        <LabelledInput
          id="contract-blanket"
          label="Blanket PO"
          className="sm:w-36"
          value={draft.blanketPo}
          onValue={(blanketPo) => set({ blanketPo })}
        />
        <div className="flex items-center gap-2 sm:pb-2">
          <Checkbox
            id="contract-preferred"
            checked={draft.preferred}
            onCheckedChange={(next) => set({ preferred: next === true })}
          />
          <Label htmlFor="contract-preferred">Preferred</Label>
        </div>
        <Button type="submit" disabled={save.busy}>
          Save contract
        </Button>
        {(draft.processCode || draft.supplierCode) && (
          <Button variant="ghost" onClick={() => setDraft(emptyDraft)}>
            Clear
          </Button>
        )}
      </div>
      {save.error && <ErrorMessage message={save.error} />}
      {saved && <p className="text-muted-foreground text-sm">{saved}</p>}
    </form>
  );
}
