import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpecDetail, SpecKit } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, BoxesIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Panel } from "@/components/app/page";
import { describeFailure } from "@/components/production/status";
import { SpecStatusBadge } from "@/components/specs/spec-format";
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

/** Components can be changed on the latest version while it is pending or unapproved. */
const canEditComponents = (spec: SpecDetail) =>
  !spec.archived &&
  spec.versionNo === spec.latestVersion &&
  (spec.status === "pending" || spec.status === "unapproved");

/**
 * The spec's kit: the component specs it is made of (quantity per kit), what a kit costs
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
          ? "Sold as one item: each component is made on its own job, then assembled"
          : "Make this spec a kit by listing the specs that go into it"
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
            description="A kit is sold as one item and made of other specs: a box with its partitions and pads, or boxes packed together."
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
                <Code>{use.specNo}</Code>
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

function ComponentsTable({ kit }: { readonly kit: SpecKit }) {
  return (
    <div className="overflow-x-auto">
      <Table aria-label="Components">
        <TableHeader>
          <TableRow>
            <TableHead>Component</TableHead>
            <TableHead className="text-right">Per kit</TableHead>
            <TableHead className="text-right">Free stock</TableHead>
            <TableHead>Notes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {kit.components.map((c) => (
            <TableRow key={c.seq}>
              <TableCell>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/specs/$specNo"
                    params={{ specNo: String(c.specNo) }}
                    search={{}}
                    className="hover:text-brand underline-offset-4 hover:underline"
                  >
                    <Code>{c.specNo}</Code>
                  </Link>
                  <span className="text-muted-foreground font-mono text-xs">v{c.versionNo}</span>
                  <SpecStatusBadge status={c.status} />
                </div>
                <div className="text-muted-foreground text-xs">
                  {c.description || c.customerRef || "No description"}
                </div>
              </TableCell>
              <TableCell className="text-right tabular">{formatNumber(c.qtyPerKit)}</TableCell>
              <TableCell className="text-right tabular">{formatInteger(c.freeStockQty)}</TableCell>
              <TableCell className="text-muted-foreground text-xs">{c.notes || "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function KitCosting({ kit }: { readonly kit: SpecKit }) {
  const uncosted = [...new Set(kit.costs.flatMap((c) => c.uncostedSpecNos))];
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
        Each component at its own spec's costing for the quantity the kits need, plus the assembly
        steps on this spec's route (set-up and run time, crew and labour rate).
        {uncosted.length > 0 && ` Not costed yet, counted as nothing: ${uncosted.join(", ")}.`}
      </p>
    </div>
  );
}

interface Row {
  readonly key: string;
  specNo: string;
  qtyPerKit: string;
  notes: string;
}

const newRow = (): Row => ({ key: crypto.randomUUID(), specNo: "", qtyPerKit: "1", notes: "" });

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
          key: crypto.randomUUID(),
          specNo: String(c.specNo),
          qtyPerKit: String(c.qtyPerKit),
          notes: c.notes,
        }))
      : [newRow()],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onSave = async () => {
    setError(null);
    const filled = rows.filter((r) => r.specNo.trim() !== "");
    const components = [];
    for (const [index, row] of filled.entries()) {
      const specNo = Number(row.specNo);
      const qtyPerKit = Number(row.qtyPerKit);
      if (!Number.isInteger(specNo) || specNo <= 0) {
        return setError(`Row ${index + 1}: enter a spec number.`);
      }
      if (!Number.isFinite(qtyPerKit) || qtyPerKit <= 0) {
        return setError(`Row ${index + 1}: enter how many go in one kit.`);
      }
      components.push({
        componentSpecNo: specNo,
        qtyPerKit,
        ...(row.notes.trim() ? { notes: row.notes.trim() } : {}),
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
          ? `Spec ${spec.specNo} is a kit of ${components.length} ${components.length === 1 ? "component" : "components"}`
          : `Spec ${spec.specNo} is no longer a kit`,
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
          The specs that go into one {spec.description || `spec ${spec.specNo}`}, and how many of
          each. Ordering the kit makes each on its own job or takes it from stock.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <div className="text-muted-foreground grid grid-cols-[7rem_5.5rem_1fr_2.25rem] gap-2 text-xs font-medium">
          <span>Spec</span>
          <span>Per kit</span>
          <span>Notes</span>
          <span />
        </div>
        {rows.map((row, index) => (
          <div key={row.key} className="grid grid-cols-[7rem_5.5rem_1fr_2.25rem] gap-2">
            <Input
              aria-label={`Component ${index + 1} spec`}
              inputMode="numeric"
              value={row.specNo}
              onChange={(e) => update(row.key, { specNo: e.target.value })}
              className="font-mono"
            />
            <Input
              aria-label={`Component ${index + 1} per kit`}
              type="number"
              min={0}
              step="any"
              value={row.qtyPerKit}
              onChange={(e) => update(row.key, { qtyPerKit: e.target.value })}
              className="tabular"
            />
            <Input
              aria-label={`Component ${index + 1} notes`}
              value={row.notes}
              onChange={(e) => update(row.key, { notes: e.target.value })}
              placeholder="Optional"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove component ${index + 1}`}
              onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setRows((current) => [...current, newRow()])}
        >
          <PlusIcon />
          Add component
        </Button>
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
