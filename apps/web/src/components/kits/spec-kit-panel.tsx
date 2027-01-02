import { useAtomValue } from "@effect/atom-react";
import type { SpecComponentInput, SpecDetail, SpecKit } from "@rl-one/domain";
import { isItemNo, itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BoxesIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { columnIf } from "@/components/data-table/column-if";
import { DialogButtons, DialogHead, dialogWhen } from "@/components/dialog-parts";
import { ItemNumberField } from "@/components/kits/item-number-field";
import { fillColumn, OneLine } from "@/components/one-line";
import { describeFailure } from "@/components/production/status";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { SpecStatusBadge } from "@/components/specs/spec-format";
import { PartPicker } from "@/components/stock/part-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { kitsKey, setSpecComponentsAtom, specKitQuery } from "@/rpc/kits";
import { specsKey } from "@/rpc/specs";
import { partsOfKindAtom } from "@/rpc/stock";
import { KitItem, UnratedMachines } from "./kit-parts";

/**
 * The items and bought-in parts a kit is made of, what one costs, and the kits this item goes
 * into. Hidden for an item that is neither a kit nor a component and can't be edited.
 */
export function SpecKitPanel({ spec }: { readonly spec: SpecDetail }) {
  const result = useAtomValue(specKitQuery(spec.specNo, spec.versionNo));
  const [editing, setEditing] = useState(false);
  const { can, canCall } = useAccess();
  if (!AsyncResult.isSuccess(result)) return null;
  const kit = result.value;
  const editable =
    !spec.archived &&
    spec.versionNo === spec.latestVersion &&
    (spec.status === "pending" || spec.status === "unapproved") &&
    canCall("setSpecComponents");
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
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a table. */}
          <div role="group" aria-label="Components">
            <DataTable
              rows={kit.components}
              columns={componentColumns(kit.components)}
              rowKey={(c) => c.seq}
            />
          </div>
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
              <KitItem specNo={use.specNo}>{itemNumber(use.specNo, use.versionNo)}</KitItem>{" "}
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
  const when = (some: (c: KitComponent) => boolean, column: Column<KitComponent>) =>
    columnIf(components.some(some), column);
  const nameOf = (c: KitComponent) =>
    c.specNo === null ? c.partNo : itemNumber(c.specNo, c.versionNo);
  return [
    {
      header: "Component",
      cell: (c) => <KitItem specNo={c.specNo}>{nameOf(c)}</KitItem>,
      sort: nameOf,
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
              {["Kits", "Components", "Assembly labour", "Cost a kit"].map((heading) => (
                <TableHead key={heading} className="text-right">
                  {heading}
                </TableHead>
              ))}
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
      <UnratedMachines machines={kit.unratedMachines} />
    </div>
  );
}

interface Row {
  readonly key: string;
  /** An item, or a bought-in part. */
  readonly kind: "spec" | "part";
  specNo: string;
  /** 0 until one is chosen. */
  partId: number;
  /** "" for no usual supplier. */
  supplierCode: string;
  unitCost: string;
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
  supplierCode: "",
  unitCost: "",
  moq: "",
  oversPct: "",
  setupCost: "",
  qtyPerKit: "1",
  notes: "",
});

const aboveZero = (value: number | null) => (value !== null && value > 0 ? String(value) : "");

const EditComponentsDialog = dialogWhen("sm:max-w-[640px]", EditComponents);

function EditComponents({
  spec,
  kit,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly kit: SpecKit;
  readonly onDone: () => void;
}) {
  const save = useSave(setSpecComponentsAtom, [kitsKey, specsKey], describeFailure);
  const [rows, setRows] = useState<ReadonlyArray<Row>>(() =>
    kit.components.length > 0
      ? kit.components.map((c) => ({
          ...newRow(c.partId === null ? "spec" : "part"),
          specNo: c.specNo ?? "",
          partId: c.partId ?? 0,
          supplierCode: c.supplierCode ?? "",
          unitCost: c.unitCost === null ? "" : String(c.unitCost),
          moq: aboveZero(c.moq),
          oversPct: aboveZero(c.oversPct),
          setupCost: aboveZero(c.setupCost),
          qtyPerKit: String(c.qtyPerKit),
          notes: c.notes,
        }))
      : [newRow()],
  );
  const seesCosts = useAccess().can("costs.view");
  const parts = useLoaded(partsOfKindAtom("other")) ?? [];
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  /** The line just added: the cursor goes to it, for its name to be typed. */
  const [added, setAdded] = useState<string | null>(null);
  const add = (row: Row) => {
    setAdded(row.key);
    setRows((current) => [...current, row]);
  };

  const onSave = async () => {
    const components: Array<SpecComponentInput> = [];
    for (const [index, row] of rows.entries()) {
      const refuse = (why: string) => save.refuse(`Row ${index + 1}: ${why}`);
      if (row.kind === "spec" ? row.specNo.trim() === "" : row.partId === 0) continue;
      const qtyPerKit = Number(row.qtyPerKit);
      if (!Number.isFinite(qtyPerKit) || qtyPerKit <= 0) {
        return refuse("enter how many go in one kit.");
      }
      const common = { qtyPerKit, ...(row.notes.trim() ? { notes: row.notes.trim() } : {}) };
      if (row.kind === "spec") {
        const specNo = row.specNo.trim().toUpperCase();
        if (!isItemNo(specNo)) return refuse("enter an item number, like CPP1001.");
        components.push({ componentSpecNo: specNo, ...common });
        continue;
      }
      const figures = { unitCost: 0, moq: 0, oversPct: 0, setupCost: 0 };
      for (const [field, what] of [
        ["unitCost", "what one costs"],
        ["moq", "the minimum order as a number"],
        ["oversPct", "the overs % as a number"],
        ["setupCost", "the set-up as a number"],
      ] as const) {
        const value = Number(row[field]);
        if (!Number.isFinite(value) || value < 0) {
          return refuse(`enter ${what}, or leave it empty.`);
        }
        figures[field] = value;
      }
      const { unitCost, setupCost, ...terms } = figures;
      components.push({
        componentPartId: row.partId,
        ...common,
        ...(row.supplierCode === "" ? {} : { supplierCode: row.supplierCode }),
        ...(row.unitCost.trim() === "" ? {} : { unitCost }),
        ...terms,
        ...(seesCosts ? { setupCost } : {}),
      });
    }
    const saved = await save.run({ specNo: spec.specNo, versionNo: spec.versionNo, components });
    if (!saved) return;
    toast.success(
      components.length > 0
        ? `Item ${spec.specNo} is a kit of ${components.length} ${components.length === 1 ? "component" : "components"}`
        : `Item ${spec.specNo} is no longer a kit`,
    );
    onDone();
  };

  return (
    <div className="grid gap-5">
      <DialogHead title="Kit components">
        The items and bought-in parts that go into one {spec.description || `item ${spec.specNo}`},
        and how many of each. Ordering the kit makes each item on its own job, proposes a purchase
        order for bought-in parts, or takes them from stock.
      </DialogHead>

      <div className="grid gap-2">
        <div className="text-muted-foreground grid grid-cols-[minmax(10rem,1.4fr)_5.5rem_1fr_2.25rem] gap-2 text-xs font-medium">
          <span>Component</span>
          <span>Per kit</span>
          <span>Notes</span>
          <span />
        </div>
        {rows.map((row, index) => {
          const n = index + 1;
          const box = (
            name: string,
            field: "unitCost" | "moq" | "oversPct" | "setupCost" | "qtyPerKit" | "notes",
            rest: ComponentProps<typeof Input>,
          ) => (
            <Input
              aria-label={`Component ${n} ${name}`}
              value={row[field]}
              onChange={(e) => update(row.key, { [field]: e.target.value })}
              {...rest}
            />
          );
          const figure = { type: "number", min: 0, step: "any", className: "tabular" };
          return (
            <div key={row.key} className="grid gap-2">
              {row.kind === "part" && (
                <PartPicker
                  startOpen={row.key === added}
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
                    autoFocus={row.key === added}
                    label={`Component ${n} item`}
                    value={row.specNo}
                    customerCode={spec.customerCode}
                    placeholder="Number or name"
                    onChange={(specNo) => update(row.key, { specNo })}
                  />
                ) : (
                  box("cost each", "unitCost", {
                    ...figure,
                    placeholder: "$ each",
                    disabled: !seesCosts,
                  })
                )}
                {box("per kit", "qtyPerKit", figure)}
                {box("notes", "notes", { placeholder: "Optional" })}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove component ${n}`}
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                >
                  <Trash2Icon />
                </Button>
              </div>
              {row.kind === "part" && (
                <>
                  <SupplierSelect
                    label={`Component ${n} supplier`}
                    anyLabel="No usual supplier"
                    value={row.supplierCode}
                    onChange={(code) => update(row.key, { supplierCode: code ?? "" })}
                  />
                  <div className="grid grid-cols-3 gap-2">
                    {box("minimum order", "moq", { ...figure, placeholder: "Min. order" })}
                    {box("overs %", "oversPct", { ...figure, placeholder: "Overs %" })}
                    {box("set-up", "setupCost", {
                      ...figure,
                      placeholder: "$ set-up",
                      disabled: !seesCosts,
                    })}
                  </div>
                </>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => add(newRow())}>
            <PlusIcon />
            Add component
          </Button>
          <Button variant="outline" size="sm" onClick={() => add(newRow("part"))}>
            <PlusIcon />
            Add bought-in part
          </Button>
        </div>
      </div>

      <Refusal message={save.error} />

      <DialogButtons
        onCancel={onDone}
        save="Save components"
        disabled={save.busy}
        onSave={onSave}
      />
    </div>
  );
}
