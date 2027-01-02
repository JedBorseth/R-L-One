import { useAtomValue } from "@effect/atom-react";
import {
  innerSleeveHasOwnSize,
  innerSleeveOf,
  listChanges,
  type SpecDesignPatch,
  type SpecDetail,
  specChanges,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Layers2Icon, PencilIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { noteLiveChange } from "@/lib/live-queries";
import { scoresInches, sizeInches } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { supplierMaterialsAtom } from "@/rpc/estimating";
import { productionKey } from "@/rpc/production";
import { setSpecRouteMutation, specsKey, updateSpecVersionMutation } from "@/rpc/specs";
import { partsOfKindAtom } from "@/rpc/stock";
import { type SpecFormProps, specDialog } from "./spec-dialog";
import { parseSixteenths, sixteenthsText } from "./spec-format";
import { changeReaches, useCanEditDesign } from "./spec-in-place";
import { isSpecEditable } from "./spec-readiness";

/**
 * A laminated box's inner sleeve: on or off, its size, its board (sheets ordered for the job or
 * a stock sheet) and the route steps that make it. Unless it has a size of its own (a won
 * quote's inner piece, or typed here), it is cut to the spec's blank length and cross scores
 * and is as tall as its depth score, so it always lines up with the outer.
 */
export function SpecLamination({ spec }: { readonly spec: SpecDetail }) {
  const [open, setOpen] = useState(false);
  const editable = useCanEditDesign()(spec);
  if (!spec.innerSleeve && !editable) return null;
  const sleeve = innerSleeveOf(spec);
  const ownSize = innerSleeveHasOwnSize(spec);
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
          <Fact name="Inner sleeve">
            {sleeve ? (
              <>
                <span className="tabular">
                  {sizeInches([sleeve.blankWidth16ths, sleeve.blankLength16ths])}
                </span>
                {spec.innerPieces > 1 && <> · {spec.innerPieces} a box</>}
                <div className="text-muted-foreground mt-0.5 text-xs tabular">
                  {ownSize
                    ? sleeve.crossScores16ths.length > 0
                      ? `Its own size, scored at ${scoresInches(sleeve.crossScores16ths)}`
                      : "Its own size, no scores"
                    : `Scored at ${scoresInches(sleeve.crossScores16ths)}, the same as the outer`}
                </div>
              </>
            ) : (
              <span className="text-warning-ink">
                Needs the outer's scores: mill scores with its depth, and cross scores that add up
                to the blank length. The sleeve is cut to them.
              </span>
            )}
          </Fact>
          <Fact name="Sleeve board">
            <InnerBoardName spec={spec} />
          </Fact>
          <Fact name="Steps that make it" className="mt-0.5 flex flex-wrap gap-1.5">
            {steps.length > 0 ? (
              steps.map((op) => <Code key={op.seq}>{op.machineCode}</Code>)
            ) : (
              <span className="text-muted-foreground">None marked</span>
            )}
          </Fact>
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          A laminated box has a sleeve glued to the back of its body, cut to the same blank and
          scores or to a size of its own.
        </p>
      )}
      <LaminationDialog spec={spec} open={open} onOpenChange={setOpen} />
    </Panel>
  );
}

const LaminationDialog = specDialog(LaminationForm, { className: "sm:max-w-lg" });

function Fact({
  name,
  className = "mt-0.5",
  children,
}: {
  readonly name: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{name}</dt>
      <dd className={className}>{children}</dd>
    </div>
  );
}

function InnerBoardName({ spec }: { readonly spec: SpecDetail }) {
  const options = useBoardOptions();
  const value = boardValue(spec);
  if (value === "none") return <span className="text-muted-foreground">Not chosen</span>;
  return <span>{options.find(([board]) => board === value)?.[1] ?? "…"}</span>;
}

const boardValue = ({
  innerSupplierMaterialId: material,
  innerStockBoardPartId: part,
}: SpecDetail) =>
  material !== null ? `material:${material}` : part !== null ? `part:${part}` : "none";

/** Board grades bought from a supplier, then stocked board sheets. */
function useBoardOptions(): ReadonlyArray<readonly [value: string, label: string]> {
  const materials = useAtomValue(supplierMaterialsAtom({}));
  const parts = useAtomValue(partsOfKindAtom("board"));
  return [
    ...(AsyncResult.isSuccess(materials) ? materials.value : []).map(
      (m) => [`material:${m.id}`, `Ordered: ${m.grade} · ${m.supplierCode}`] as const,
    ),
    ...(AsyncResult.isSuccess(parts) ? parts.value : []).map(
      (p) =>
        [
          `part:${p.id}`,
          `Stock sheet: ${p.partNo}${p.description ? ` · ${p.description}` : ""}`,
        ] as const,
    ),
  ];
}

function LaminationForm({ spec, onDone }: SpecFormProps) {
  const keys = [specsKey, productionKey];
  const update = useSave(updateSpecVersionMutation, keys);
  const reroute = useSave(setSpecRouteMutation, keys);
  const options = useBoardOptions();
  const [on, setOn] = useState(true);
  const [own, setOwn] = useState(innerSleeveHasOwnSize(spec));
  const [height, setHeight] = useState(sixteenthsText(spec.innerBlankWidth16ths));
  const [length, setLength] = useState(sixteenthsText(spec.innerBlankLength16ths));
  const [two, setTwo] = useState(spec.innerPieces > 1);
  const [board, setBoard] = useState(boardValue(spec));
  const [inner, setInner] = useState<ReadonlySet<number>>(
    () => new Set(spec.route.filter((op) => op.piece === "inner").map((op) => op.seq)),
  );
  const [reason, setReason] = useState("");
  // The item as it was when this opened: the server refuses to save over a newer one.
  // Once refused, the newer one is what is shown and what saving again goes over.
  const [openedOn, setOpenedOn] = useState<SpecDetail | null>(spec);
  const opened = openedOn ?? spec;
  const [picks] = useState({ own, board, inner, two });
  useDirtyDialog(
    !on || own !== picks.own || board !== picks.board || inner !== picks.inner || two !== picks.two,
  );
  const saving = update.busy || reroute.busy;
  useSavingDialog(saving);

  const [kind, id] = board.split(":");
  const ownHeight = on && own ? (parseSixteenths(height) ?? 0) : 0;
  const ownLength = on && own ? (parseSixteenths(length) ?? 0) : 0;
  // Its scores stay while its length does; a new length leaves it unscored.
  const keepScores = ownLength > 0 && ownLength === spec.innerBlankLength16ths;
  const design: SpecDesignPatch = {
    innerSleeve: on,
    innerSupplierMaterialId: on && kind === "material" ? Number(id) : null,
    innerStockBoardPartId: on && kind === "part" ? Number(id) : null,
    innerBlankWidth16ths: ownHeight,
    innerBlankLength16ths: ownLength,
    innerCrossScores16ths: keepScores ? spec.innerCrossScores16ths : [],
    // A count set some other way than here stays while the tick does.
    innerPieces: on && two ? Math.max(2, spec.innerPieces) : 1,
  };
  const changes = specChanges(opened, design);
  const asks = spec.inUse.ordered && changes.asks.length > 0;
  // An approved item's route is open only once a change to its design left it out of date.
  const canMark =
    isSpecEditable(spec) || spec.outdated.route.length > 0 || changes.route.length > 0;

  const save = async () => {
    reroute.refuse(null);
    if (asks && reason.trim() === "") {
      return update.refuse(`Give a reason for changing its ${listChanges(changes.asks)}.`);
    }
    if (on && own && !(ownHeight > 0 && ownLength > 0)) {
      return update.refuse(
        "Enter the sleeve's height and length in inches, or make it the outer's size.",
      );
    }
    const { specNo, versionNo } = spec;
    const { design: seen, route: seenRoute } = opened.revisions;
    const why = asks ? { reason: reason.trim() } : {};
    if (!(await update.run({ specNo, versionNo, seen, ...why, ...design }))) {
      noteLiveChange();
      return setOpenedOn(null);
    }
    const piece = (seq: number): "inner" | "outer" => (on && inner.has(seq) ? "inner" : "outer");
    if (canMark && opened.route.some((op) => op.piece !== piece(op.seq))) {
      const route = opened.route.map((op) => ({
        seq: op.seq,
        machineCode: op.machineCode,
        operationCode: op.operationCode,
        setupMinutes: op.setupMinutes,
        runSpeed: op.runSpeed,
        operators: op.operators,
        outsideProcessCode: op.outsideProcessCode,
        piece: piece(op.seq),
      }));
      if (!(await reroute.run({ specNo, versionNo, seen: seenRoute, route }))) return;
    }
    toast.success(on ? `Item ${specNo} has an inner sleeve` : `Item ${specNo} is not laminated`);
    onDone();
  };

  return (
    <form noValidate onSubmit={submits(save)} className="grid gap-5">
      <DialogHead title="Lamination">
        The inner sleeve is cut to this item's blank length and cross scores and is as tall as its
        depth score, so it lines up with the outer, unless you give it a size of its own.
      </DialogHead>
      <TickBox
        id="inner-sleeve"
        checked={on}
        onChange={setOn}
        className={TICK}
        label="Laminated: an inner sleeve glued to the back of the body"
      />
      {on && (
        <>
          <TickBox
            id="inner-two"
            checked={two}
            onChange={setTwo}
            className={TICK}
            label="Two sleeves in one box: it is joined from two sheets"
          />
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Sleeve size</legend>
            <TickBox
              id="inner-own-size"
              checked={own}
              onChange={setOwn}
              className={TICK}
              label="Its own size, not the outer's"
            />
            {own && (
              <div className="grid grid-cols-2 gap-3">
                {[
                  { id: "inner-height", label: "Height (in)", value: height, set: setHeight },
                  { id: "inner-length", label: "Length (in)", value: length, set: setLength },
                ].map(({ id, label, value, set }) => (
                  <Labelled key={id} tight id={id} label={label}>
                    <Input
                      reads="size"
                      id={id}
                      inputMode="decimal"
                      value={value}
                      onChange={(e) => set(e.target.value)}
                    />
                  </Labelled>
                ))}
              </div>
            )}
          </fieldset>
          <Labelled id="inner-board" label="Sleeve board">
            <Choice
              value={board}
              onChange={setBoard}
              options={[["none", "Not chosen yet"], ...options]}
              placeholder="Choose the board"
              id="inner-board"
              className="w-full"
            />
          </Labelled>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Steps that make the sleeve</legend>
            {spec.route.length === 0 && (
              <p className="text-muted-foreground text-sm">This item has no route yet.</p>
            )}
            {spec.route.map((op) => (
              <TickBox
                key={op.seq}
                id={`inner-step-${op.seq}`}
                checked={inner.has(op.seq)}
                disabled={!canMark}
                onChange={(ticked) =>
                  setInner(
                    (prev) =>
                      new Set(
                        ticked ? [...prev, op.seq] : [...prev].filter((seq) => seq !== op.seq),
                      ),
                  )
                }
                className="gap-2.5"
                label={
                  <>
                    <Code>{op.machineCode}</Code>
                    {op.operationCode && (
                      <span className="text-muted-foreground text-xs">{op.operationCode}</span>
                    )}
                  </>
                }
              />
            ))}
          </fieldset>
        </>
      )}
      {asks && (
        <Labelled tight id="sleeve-reason" label="Reason">
          <Input
            id="sleeve-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            This item has been ordered. {changeReaches(spec, changes)}
          </p>
        </Labelled>
      )}
      <Refusal message={update.error ?? reroute.error} plain />
      <DialogButtons quiet onCancel={onDone} save="Save" disabled={saving} />
    </form>
  );
}

const TICK = "items-start gap-2.5";
