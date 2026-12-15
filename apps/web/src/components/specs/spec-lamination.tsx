import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { innerSleeveOf, type SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Layers2Icon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import { scoresInches, sizeInches } from "@/lib/units";
import { supplierMaterialsAtom } from "@/rpc/estimating";
import { productionKey } from "@/rpc/production";
import { setSpecRouteMutation, specsKey, updateSpecVersionMutation } from "@/rpc/specs";
import { partsOfKindAtom } from "@/rpc/stock";

/**
 * A laminated box's inner sleeve: on or off, its board (sheets ordered for the job or a stock
 * sheet) and the route steps that make it. The sleeve keeps no size of its own: it is cut to
 * the spec's blank length and cross scores and is as tall as its depth score, so it always
 * lines up with the outer.
 */
export function SpecLamination({ spec }: { readonly spec: SpecDetail }) {
  const [open, setOpen] = useState(false);
  const editable =
    spec.versionNo === spec.latestVersion &&
    (spec.status === "pending" || spec.status === "unapproved");
  if (!spec.innerSleeve && !editable) return null;
  const sleeve = innerSleeveOf(spec);
  const steps = spec.route.filter((op) => op.piece === "inner");
  return (
    <Panel
      title="Lamination"
      description={spec.innerSleeve ? "An inner sleeve glued to the back" : "Not laminated"}
      action={
        editable && (
          <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
            {spec.innerSleeve ? <PencilIcon /> : <Layers2Icon />}
            {spec.innerSleeve ? "Change" : "Add an inner sleeve"}
          </Button>
        )
      }
    >
      {spec.innerSleeve ? (
        <dl className="space-y-2.5 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">Inner sleeve</dt>
            <dd className="mt-0.5">
              {sleeve ? (
                <>
                  <span className="tabular">
                    {sizeInches([sleeve.blankWidth16ths, sleeve.blankLength16ths])}
                  </span>
                  <div className="text-muted-foreground mt-0.5 text-xs tabular">
                    Scored at {scoresInches(sleeve.crossScores16ths)}, the same as the outer
                  </div>
                </>
              ) : (
                <span className="text-warning-ink">
                  Needs the outer's scores: mill scores with its depth, and cross scores that add up
                  to the blank length. The sleeve is cut to them.
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Sleeve board</dt>
            <dd className="mt-0.5">
              <InnerBoardName spec={spec} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Steps that make it</dt>
            <dd className="mt-0.5 flex flex-wrap gap-1.5">
              {steps.length > 0 ? (
                steps.map((op) => <Code key={op.seq}>{op.machineCode}</Code>)
              ) : (
                <span className="text-muted-foreground">None marked</span>
              )}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          A laminated box has a sleeve glued to the back of its body, cut to the same blank and
          scores.
        </p>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          {open && <LaminationForm spec={spec} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function InnerBoardName({ spec }: { readonly spec: SpecDetail }) {
  const options = useBoardOptions();
  if (spec.innerSupplierMaterialId === null && spec.innerStockBoardPartId === null) {
    return <span className="text-muted-foreground">Not chosen</span>;
  }
  const value = boardValue(spec.innerSupplierMaterialId, spec.innerStockBoardPartId);
  return <span>{options.find((o) => o.value === value)?.label ?? "…"}</span>;
}

const boardValue = (material: number | null, part: number | null) =>
  material !== null ? `material:${material}` : part !== null ? `part:${part}` : "none";

/** Board grades bought from a supplier, then stocked board sheets. */
function useBoardOptions(): ReadonlyArray<{ readonly value: string; readonly label: string }> {
  const materials = useAtomValue(supplierMaterialsAtom({}));
  const parts = useAtomValue(partsOfKindAtom("board"));
  return [
    ...(AsyncResult.isSuccess(materials) ? materials.value : []).map((m) => ({
      value: `material:${m.id}`,
      label: `Ordered: ${m.grade} · ${m.supplierCode}`,
    })),
    ...(AsyncResult.isSuccess(parts) ? parts.value : []).map((p) => ({
      value: `part:${p.id}`,
      label: `Stock sheet: ${p.partNo}${p.description ? ` · ${p.description}` : ""}`,
    })),
  ];
}

function LaminationForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateSpecVersionMutation, { mode: "promiseExit" });
  const setRoute = useAtomSet(setSpecRouteMutation, { mode: "promiseExit" });
  const options = useBoardOptions();
  const [on, setOn] = useState(true);
  const [board, setBoard] = useState(
    boardValue(spec.innerSupplierMaterialId, spec.innerStockBoardPartId),
  );
  const [inner, setInner] = useState<ReadonlySet<number>>(
    () => new Set(spec.route.filter((op) => op.piece === "inner").map((op) => op.seq)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const keys = [specsKey, productionKey];
    const [kind, id] = board.split(":");
    const updated = await update({
      payload: {
        specNo: spec.specNo,
        innerSleeve: on,
        innerSupplierMaterialId: on && kind === "material" ? Number(id) : null,
        innerStockBoardPartId: on && kind === "part" ? Number(id) : null,
      },
      reactivityKeys: keys,
    });
    if (Exit.isFailure(updated)) {
      setSaving(false);
      setError(describeExit(updated));
      return;
    }
    const piece = (seq: number) => (on && inner.has(seq) ? "inner" : "outer");
    if (spec.route.some((op) => op.piece !== piece(op.seq))) {
      const routed = await setRoute({
        payload: {
          specNo: spec.specNo,
          route: spec.route.map((op) => ({
            seq: op.seq,
            machineCode: op.machineCode,
            operationCode: op.operationCode,
            setupMinutes: op.setupMinutes,
            runSpeed: op.runSpeed,
            operators: op.operators,
            outsideProcessCode: op.outsideProcessCode,
            piece: piece(op.seq),
          })),
        },
        reactivityKeys: keys,
      });
      if (Exit.isFailure(routed)) {
        setSaving(false);
        setError(describeExit(routed));
        return;
      }
    }
    toast.success(
      on ? `Spec ${spec.specNo} has an inner sleeve` : `Spec ${spec.specNo} is not laminated`,
    );
    onDone();
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Lamination</DialogTitle>
        <DialogDescription>
          The inner sleeve is cut to this spec's blank length and cross scores and is as tall as its
          depth score, so it lines up with the outer. It has no size of its own to set.
        </DialogDescription>
      </DialogHeader>
      <div className="flex items-start gap-2.5">
        <Checkbox id="inner-sleeve" checked={on} onCheckedChange={(c) => setOn(c === true)} />
        <Label htmlFor="inner-sleeve" className="font-normal">
          Laminated: an inner sleeve glued to the back of the body
        </Label>
      </div>
      {on && (
        <>
          <div className="grid gap-2">
            <Label htmlFor="inner-board">Sleeve board</Label>
            <Select value={board} onValueChange={setBoard}>
              <SelectTrigger id="inner-board" className="w-full">
                <SelectValue placeholder="Choose the board" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not chosen yet</SelectItem>
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Steps that make the sleeve</legend>
            {spec.route.length === 0 && (
              <p className="text-muted-foreground text-sm">This spec has no route yet.</p>
            )}
            {spec.route.map((op) => (
              <div key={op.seq} className="flex items-center gap-2.5">
                <Checkbox
                  id={`inner-step-${op.seq}`}
                  checked={inner.has(op.seq)}
                  onCheckedChange={(c) =>
                    setInner((prev) => {
                      const next = new Set(prev);
                      if (c === true) next.add(op.seq);
                      else next.delete(op.seq);
                      return next;
                    })
                  }
                />
                <Label htmlFor={`inner-step-${op.seq}`} className="font-normal">
                  <Code>{op.machineCode}</Code>
                  {op.operationCode && (
                    <span className="text-muted-foreground text-xs">{op.operationCode}</span>
                  )}
                </Label>
              </div>
            ))}
          </fieldset>
        </>
      )}
      {error && (
        <p role="alert" className="text-critical-ink text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
