import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpecComponentInput, SpecDetail, SpecKit } from "@rl-one/domain";
import { isItemNo, itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, BoxesIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { ItemNumberField } from "@/components/kits/item-number-field";
import { fillColumn, OneLine } from "@/components/one-line";
import { describeFailure } from "@/components/production/status";
import { SpecStatusBadge } from "@/components/specs/spec-format";
import { PartPicker } from "@/components/stock/part-picker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { kitsKey, setSpecComponentsAtom, specKitQuery } from "@/rpc/kits";
import { specsKey } from "@/rpc/specs";
import { partsOfKindAtom } from "@/rpc/stock";
import { suppliersAtom } from "@/rpc/suppliers";

/** Components can be changed on the latest version while it is pending or unapproved. */
const canEditComponents = (spec: SpecDetail) =>
  !spec.archived &&
  spec.versionNo === spec.latestVersion &&
  (spec.status === "pending" || spec.status === "unapproved");

/**
 * The spec's kit: the specs and bought-in parts it is made of (quantity per kit), what a kit costs
 * (components plus assembly labour), and the kits this spec goes into. Hidden for a spec
 * that is neither a kit nor a component and cannot be edited.
 */
export function SpecKitPanel({ spec }: { readonly spec: SpecDetail }) {
  const result = useAtomValue(specKitQuery(spec.specNo, spec.versionNo));
  const [editing, setEditing] = useState(false);
  const { can, canCall } = useAccess();
  if (!AsyncResult.isSuccess(result)) return null;
  const kit = result.value;
  const editable = canEditComponents(spec) && canCall("setSpecComponents");
  const isKit = kit.components.length > 0;
  if (!isKit && kit.usedIn.length === 0 && !editable) return null;

  return (
    <Panel
      title="Kit components"
      description={
        isKit
          ? "Sold as one item: each component is made on its own job or bought in, then assembled"
          : "Make this item a kit by listing the items and bought-in parts that go into it"
      }
      action={
        editable && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {isKit ? <PencilIcon /> : <PlusIcon />}
            {isKit ? "Edit components" : "Add components"}
          </Button>
        )
      }
      contentClassName="space-y-5"
    >
      {isKit ? (
        <>
          <ComponentsTable kit={kit} />
          {/* Without `costs.view` the server sends no costing. */}
          {can("costs.view") && <KitCosting kit={kit} />}
        </>
      ) : (
        kit.usedIn.length === 0 && (
          <EmptyMessage
            icon={BoxesIcon}
            title="Not a kit"
            description="A kit is sold as one item and made of other items and bought-in parts: a box with its partitions and pads, or boxes packed together."
          />
        )
      )}
      {kit.usedIn.length > 0 && (
        <div className="text-sm">
          <span className="text-muted-foreground">A component of </span>
          {kit.usedIn.map((use, i) => (
            <span key={use.specNo}>
              {i > 0 && ", "}
              <Link
                to="/specs/$specNo"
                params={{ specNo: String(use.specNo) }}
                search={{}}
                className="hover:text-brand underline-offset-4 hover:underline"
              >
                <Code>{itemNumber(use.specNo, use.versionNo)}</Code>
              </Link>{" "}
              <span className="text-muted-foreground">
                ({formatNumber(use.qtyPerKit)} per kit
                {use.description ? `, ${use.description}` : ""})
              </span>
            </span>
          ))}
        </div>
      )}
      <EditComponentsDialog spec={spec} kit={kit} open={editing} onOpenChange={setEditing} />
    </Panel>
  );
}

type KitComponent = SpecKit["components"][number];

/** What only a bought-in component has shows only for a kit that has some. */
const componentColumns = (
  components: ReadonlyArray<KitComponent>,
): ReadonlyArray<Column<KitComponent>> => {
  const when = (
    some: (c: KitComponent) => boolean,
    column: Column<KitComponent>,
  ): ReadonlyArray<Column<KitComponent>> => (components.some(some) ? [column] : []);
  return [
    {
      header: "Component",
      cell: (c) =>
        c.specNo === null ? (
          <Code>{c.partNo}</Code>
        ) : (
          <Link
            to="/specs/$specNo"
            params={{ specNo: String(c.specNo) }}
            search={{}}
            className="hover:text-brand underline-offset-4 hover:underline"
          >
            <Code>{itemNumber(c.specNo, c.versionNo)}</Code>
          </Link>
        ),
      sort: (c) => (c.specNo === null ? c.partNo : itemNumber(c.specNo, c.versionNo)),
    },
    {
      header: "Description",
      cell: (c) => <OneLine fill>{c.description || c.customerRef || "No description"}</OneLine>,
      sort: (c) => c.description || c.customerRef,
      className: fillColumn,
    },
    ...when((c) => c.status !== null, {
      header: "Status",
      cell: (c) => (c.status === null ? "—" : <SpecStatusBadge status={c.status} />),
      sort: (c) => c.status,
      priority: 1,
    }),
    ...when((c) => c.boughtIn, {
      header: "Supply",
      cell: (c) => (c.boughtIn ? <StatusBadge tone="info">Bought in</StatusBadge> : "Made here"),
      sort: (c) => (c.boughtIn ? "Bought in" : "Made here"),
      priority: 1,
    }),
    ...when((c) => Boolean(c.supplierName), {
      header: "Supplier",
      cell: (c) => c.supplierName || "—",
      sort: (c) => c.supplierName,
      priority: 2,
    }),
    ...when((c) => c.unitCost !== null, {
      header: "Cost each",
      cell: (c) => formatMoney(c.unitCost),
      sort: (c) => c.unitCost,
      numeric: true,
      priority: 1,
    }),
    ...when((c) => c.moq > 0, {
      header: "Minimum",
      cell: (c) => (c.moq > 0 ? formatInteger(c.moq) : "—"),
      sort: (c) => c.moq,
      numeric: true,
      priority: 2,
    }),
    ...when((c) => c.oversPct > 0, {
      header: "Overs",
      cell: (c) => (c.oversPct > 0 ? `${formatNumber(c.oversPct)}%` : "—"),
      sort: (c) => c.oversPct,
      numeric: true,
      priority: 3,
    }),
    ...when((c) => c.setupCost !== null && c.setupCost > 0, {
      header: "Set-up",
      cell: (c) => (c.setupCost !== null && c.setupCost > 0 ? formatMoney(c.setupCost) : "—"),
      sort: (c) => c.setupCost,
      numeric: true,
      priority: 3,
    }),
    {
      header: "Per kit",
      cell: (c) => formatNumber(c.qtyPerKit),
      sort: (c) => c.qtyPerKit,
      numeric: true,
    },
    {
      header: "Free stock",
      cell: (c) => formatInteger(c.freeStockQty),
      sort: (c) => c.freeStockQty,
      numeric: true,
    },
    ...when((c) => Boolean(c.notes), {
      header: "Notes",
      cell: (c) => <OneLine>{c.notes}</OneLine>,
      priority: 2,
    }),
  ];
};

function ComponentsTable({ kit }: { readonly kit: SpecKit }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a table.
    <div role="group" aria-label="Components">
      <DataTable
        rows={kit.components}
        columns={componentColumns(kit.components)}
        rowKey={(c) => c.seq}
      />
    </div>
  );
}

function KitCosting({ kit }: { readonly kit: SpecKit }) {
  const uncosted = [
    ...new Set(kit.costs.flatMap((c) => [...c.uncostedSpecNos, ...c.uncostedPartNos])),
  ];
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-medium">Kit cost</h3>
      <div className="overflow-x-auto">
        <Table aria-label="Kit cost">
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">Kits</TableHead>
              <TableHead className="text-right">Components</TableHead>
              <TableHead className="text-right">Assembly labour</TableHead>
              <TableHead className="text-right">Cost a kit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {kit.costs.map((c) => (
              <TableRow key={c.quantity}>
                <TableCell className="text-right tabular">{formatInteger(c.quantity)}</TableCell>
                <TableCell className="text-right tabular">
                  {formatMoney(c.componentsEach)}
                </TableCell>
                <TableCell className="text-right tabular">{formatMoney(c.labourEach)}</TableCell>
                <TableCell className="text-right font-medium tabular">
                  {formatMoney(c.totalEach)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-muted-foreground text-xs">
        Each component at its own item's costing for the quantity the kits need, or the bought-in
        parts bought for them (at least the minimum, with overs, plus any set-up), plus the assembly
        steps on this item's route (set-up and run time, crew and labour rate).
        {uncosted.length > 0 && ` Not costed yet, counted as nothing: ${uncosted.join(", ")}.`}
      </p>
    </div>
  );
}

interface Row {
  readonly key: string;
  /** A spec made here (or bought in as a spec), or a bought-in part. */
  readonly kind: "spec" | "part";
  specNo: string;
  /** The bought-in part's id; 0 until one is chosen. */
  partId: number;
  supplierCode: string;
  unitCost: string;
  /** A bought-in part's minimum order, overs % and set-up (rl-erp's kit template). */
  moq: string;
  oversPct: string;
  setupCost: string;
  qtyPerKit: string;
  notes: string;
}

const newRow = (kind: Row["kind"] = "spec"): Row => ({
  key: crypto.randomUUID(),
  kind,
  specNo: "",
  partId: 0,
  supplierCode: NO_SUPPLIER,
  unitCost: "",
  moq: "",
  oversPct: "",
  setupCost: "",
  qtyPerKit: "1",
  notes: "",
});

/** The select's value for "no usual supplier" (a select item cannot have an empty value). */
const NO_SUPPLIER = "none";

function EditComponentsDialog({
  spec,
  kit,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly kit: SpecKit;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        {open && <EditComponents spec={spec} kit={kit} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function EditComponents({
  spec,
  kit,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly kit: SpecKit;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setSpecComponentsAtom, { mode: "promiseExit" });
  const [rows, setRows] = useState<ReadonlyArray<Row>>(() =>
    kit.components.length > 0
      ? kit.components.map((c) => ({
          ...newRow(c.partId === null ? "spec" : "part"),
          specNo: c.specNo === null ? "" : String(c.specNo),
          partId: c.partId ?? 0,
          supplierCode: c.supplierCode ?? NO_SUPPLIER,
          unitCost: c.unitCost === null ? "" : String(c.unitCost),
          moq: c.moq > 0 ? String(c.moq) : "",
          oversPct: c.oversPct > 0 ? String(c.oversPct) : "",
          setupCost: c.setupCost === null || c.setupCost === 0 ? "" : String(c.setupCost),
          qtyPerKit: String(c.qtyPerKit),
          notes: c.notes,
        }))
      : [newRow()],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const seesCosts = useAccess().can("costs.view");
  const parts = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom("other")), () => []);
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onSave = async () => {
    setError(null);
    const components: Array<SpecComponentInput> = [];
    for (const [index, row] of rows.entries()) {
      if (row.kind === "spec" ? row.specNo.trim() === "" : row.partId === 0) continue;
      const qtyPerKit = Number(row.qtyPerKit);
      if (!Number.isFinite(qtyPerKit) || qtyPerKit <= 0) {
        return setError(`Row ${index + 1}: enter how many go in one kit.`);
      }
      const common = { qtyPerKit, ...(row.notes.trim() ? { notes: row.notes.trim() } : {}) };
      if (row.kind === "spec") {
        const specNo = row.specNo.trim().toUpperCase();
        if (!isItemNo(specNo)) {
          return setError(`Row ${index + 1}: enter an item number, like CPP1001.`);
        }
        components.push({ componentSpecNo: specNo, ...common });
        continue;
      }
      const unitCost = Number(row.unitCost);
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        return setError(`Row ${index + 1}: enter what one costs, or leave it empty.`);
      }
      const terms: Record<"moq" | "oversPct" | "setupCost", number> = {
        moq: 0,
        oversPct: 0,
        setupCost: 0,
      };
      for (const [field, label] of [
        ["moq", "the minimum order"],
        ["oversPct", "the overs %"],
        ["setupCost", "the set-up"],
      ] as const) {
        const text = row[field].trim();
        const value = text === "" ? 0 : Number(text);
        if (!Number.isFinite(value) || value < 0) {
          return setError(`Row ${index + 1}: enter ${label} as a number, or leave it empty.`);
        }
        terms[field] = value;
      }
      components.push({
        componentPartId: row.partId,
        ...common,
        ...(row.supplierCode === NO_SUPPLIER ? {} : { supplierCode: row.supplierCode }),
        ...(row.unitCost.trim() === "" ? {} : { unitCost }),
        moq: terms.moq,
        oversPct: terms.oversPct,
        ...(seesCosts ? { setupCost: terms.setupCost } : {}),
      });
    }
    setSaving(true);
    const exit = await save({
      payload: { specNo: spec.specNo, versionNo: spec.versionNo, components },
      reactivityKeys: [kitsKey, specsKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        components.length > 0
          ? `Item ${spec.specNo} is a kit of ${components.length} ${components.length === 1 ? "component" : "components"}`
          : `Item ${spec.specNo} is no longer a kit`,
      );
      onDone();
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Kit components</DialogTitle>
        <DialogDescription>
          The items and bought-in parts that go into one {spec.description || `item ${spec.specNo}`}
          , and how many of each. Ordering the kit makes each item on its own job, proposes a
          purchase order for bought-in parts, or takes them from stock.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <div className="text-muted-foreground grid grid-cols-[minmax(10rem,1.4fr)_5.5rem_1fr_2.25rem] gap-2 text-xs font-medium">
          <span>Component</span>
          <span>Per kit</span>
          <span>Notes</span>
          <span />
        </div>
        {rows.map((row, index) => {
          const n = index + 1;
          return (
            <div key={row.key} className="grid gap-2">
              {row.kind === "part" && (
                <PartPicker
                  id={`component-${row.key}-part`}
                  parts={parts}
                  value={row.partId}
                  onChange={(partId) => update(row.key, { partId })}
                  placeholder={`Choose bought-in part ${n}…`}
                />
              )}
              <div className="grid grid-cols-[minmax(10rem,1.4fr)_5.5rem_1fr_2.25rem] gap-2">
                {row.kind === "spec" ? (
                  <ItemNumberField
                    label={`Component ${n} item`}
                    value={row.specNo}
                    customerCode={spec.customerCode}
                    placeholder="Number or name"
                    onChange={(specNo) => update(row.key, { specNo })}
                  />
                ) : (
                  <Input
                    aria-label={`Component ${n} cost each`}
                    type="number"
                    min={0}
                    step="any"
                    value={row.unitCost}
                    onChange={(e) => update(row.key, { unitCost: e.target.value })}
                    placeholder="$ each"
                    disabled={!seesCosts}
                    className="tabular"
                  />
                )}
                <Input
                  aria-label={`Component ${n} per kit`}
                  type="number"
                  min={0}
                  step="any"
                  value={row.qtyPerKit}
                  onChange={(e) => update(row.key, { qtyPerKit: e.target.value })}
                  className="tabular"
                />
                <Input
                  aria-label={`Component ${n} notes`}
                  value={row.notes}
                  onChange={(e) => update(row.key, { notes: e.target.value })}
                  placeholder="Optional"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove component ${n}`}
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                >
                  <Trash2Icon />
                </Button>
              </div>
              {row.kind === "part" && (
                <Select
                  value={row.supplierCode}
                  onValueChange={(supplierCode) => update(row.key, { supplierCode })}
                >
                  <SelectTrigger aria-label={`Component ${n} supplier`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SUPPLIER}>No usual supplier</SelectItem>
                    {suppliers.map((s) => (
                      <SelectItem key={s.code} value={s.code}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {row.kind === "part" && (
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    aria-label={`Component ${n} minimum order`}
                    type="number"
                    min={0}
                    step="any"
                    value={row.moq}
                    onChange={(e) => update(row.key, { moq: e.target.value })}
                    placeholder="Min. order"
                    className="tabular"
                  />
                  <Input
                    aria-label={`Component ${n} overs %`}
                    type="number"
                    min={0}
                    step="any"
                    value={row.oversPct}
                    onChange={(e) => update(row.key, { oversPct: e.target.value })}
                    placeholder="Overs %"
                    className="tabular"
                  />
                  <Input
                    aria-label={`Component ${n} set-up`}
                    type="number"
                    min={0}
                    step="any"
                    value={row.setupCost}
                    onChange={(e) => update(row.key, { setupCost: e.target.value })}
                    placeholder="$ set-up"
                    disabled={!seesCosts}
                    className="tabular"
                  />
                </div>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRows((current) => [...current, newRow()])}
          >
            <PlusIcon />
            Add component
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRows((current) => [...current, newRow("part")])}
          >
            <PlusIcon />
            Add bought-in part
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={onSave} disabled={saving}>
          Save components
        </Button>
      </DialogFooter>
    </div>
  );
}
