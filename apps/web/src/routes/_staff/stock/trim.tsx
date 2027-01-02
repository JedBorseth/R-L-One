import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type BoardLot, poRefText, type TrimMove, type TrimSettings } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, ScissorsIcon, SettingsIcon, WarehouseIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { JobLink, PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, figures, lastColumn, oneLine } from "@/components/setup/setup-parts";
import { AddTrimDialog } from "@/components/stock/add-trim-dialog";
import type { TrimFrom } from "@/components/stock/move-to-trim-dialog";
import { mutationErrorMessage, stockErrors } from "@/components/stock/rpc-errors";
import { inchesTo16ths } from "@/components/stock/trim-fields";
import type { WarehouseUsePart } from "@/components/stock/warehouse-use-dialog";
import { only, wide } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatMoney, formatNumber, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { describePartNo, describeSheets, inchText } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import {
  boardLotsAtom,
  moveTrimToRackAtom,
  setTrimSettingsAtom,
  stockKey,
  trimMovesAtom,
  trimSettingsAtom,
} from "@/rpc/stock";

const MoveToTrimDialog = openedLater(() =>
  import("@/components/stock/move-to-trim-dialog").then((m) => m.MoveToTrimDialog),
);
const WarehouseUseDialog = openedLater(() =>
  import("@/components/stock/warehouse-use-dialog").then((m) => m.WarehouseUseDialog),
);

/**
 * Board inventory › Trim (Trello #100; docs/departures.md, "Trim is reused at $0"): trim kept
 * by size and grade at $0, the cut-off for what is tracked, Move to trim, Add trim for sheets
 * that were never in RL One, and every move and added lot with what stock board written off
 * cost. Small lots go on the trim rack, uncounted.
 */
export const Route = createFileRoute("/_staff/stock/trim")({ component: TrimPage });

/** "50 sheets, from 24 × 36 in" */
const cutOffText = ({ minSheets, minWidth16ths: w, minLength16ths: l }: TrimSettings) => {
  const side = (sixteenths: number | null) => (sixteenths === null ? "any" : inchText(sixteenths));
  const size = w !== null || l !== null ? `, sheets from ${side(w)} × ${side(l)} in` : "";
  return `${formatNumber(minSheets)} sheets of one size and grade${size}`;
};

/** Where trim came from: "Job 1234", the stock board cut down, or "Added by hand". */
const cameFrom = (m: TrimMove) =>
  m.source === "added"
    ? "Added by hand"
    : m.fromWoNo !== null
      ? `Job ${m.fromWoNo}`
      : `Stock board ${describePartNo(m.fromPartNo ?? "")}`;

function TrimPage() {
  const { canCall, can } = useAccess();
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<TrimFrom | null>(null);
  const [using, setUsing] = useState<WarehouseUsePart | null>(null);
  const [editing, setEditing] = useState(false);
  const settings = AsyncResult.getOrElse(useAtomValue(trimSettingsAtom), () => null);
  const toRack = useAtomSet(moveTrimToRackAtom, { mode: "promiseExit" });
  const moveRestToRack = async (lot: BoardLot) => {
    const exit = await toRack({
      payload: { partId: lot.partId, poRef: lot.poRef },
      reactivityKeys: [stockKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${formatNumber(exit.value.sheets)} sheets of ${describeSheets(lot)} moved to the rack`,
        { description: "The count is cleared; rack trim is not counted." },
      );
    } else {
      toast.error(mutationErrorMessage(exit.cause));
    }
  };

  const canRack = canCall("moveTrimToRack");
  const canUse = canCall("recordWarehouseUse");
  const lotColumns: ReadonlyArray<Column<BoardLot>> = [
    {
      header: "Trim",
      cell: (l) => <PartLink partId={l.partId}>{describeSheets(l)}</PartLink>,
      sort: (l) => describeSheets(l),
    },
    { header: "PO", cell: (l) => poRefText(l.poRef), sort: (l) => l.poRef },
    figures("Sheets", (l) => l.sheets),
    column(
      "Held for",
      (l) => l.worksOrderNo,
      (woNo) => (woNo === null ? "Free" : <JobLink woNo={woNo} />),
      { priority: 2 },
    ),
    column("In trim since", (l) => l.receivedAt, formatDate, { priority: "phone" }),
    ...lastColumn<BoardLot>(
      canRack || canUse,
      (l) =>
        l.worksOrderNo === null ? (
          <div className="flex justify-end gap-1">
            {canRack && settings !== null && l.sheets < settings.minSheets && (
              <Button size="sm" variant="ghost" onClick={() => void moveRestToRack(l)}>
                Move rest to rack
              </Button>
            )}
            {canUse && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setUsing({ id: l.partId, partNo: l.partNo, free: l.sheets, kind: "board" })
                }
              >
                <WarehouseIcon />
                Used in warehouse
              </Button>
            )}
          </div>
        ) : null,
      { keep: true },
    ),
  ];

  const moveColumns: ReadonlyArray<Column<TrimMove>> = [
    column("When", (m) => m.createdAt, dateTime),
    {
      header: "From",
      cell: (m) =>
        m.source === "job" && m.fromWoNo !== null ? (
          <span>
            Job <JobLink woNo={m.fromWoNo} />
          </span>
        ) : (
          cameFrom(m)
        ),
      sort: cameFrom,
    },
    figures("Board sheets", (m) => (m.source === "stock" ? m.fromQuantity : null), qty, {
      priority: "phone",
    }),
    {
      header: "Trim",
      cell: (m) => <PartLink partId={m.partId}>{describeSheets(m)}</PartLink>,
      sort: (m) => describeSheets(m),
    },
    figures("Sheets", (m) => m.quantity),
    { header: "PO", cell: (m) => poRefText(m.poRef), sort: (m) => m.poRef },
    ...only<TrimMove>(
      can("costs.view"),
      figures("Written off", (m) => (m.source === "stock" ? m.writeOffValue : null), formatMoney),
    ),
    wide("Reason", (m) => m.reason, { priority: 2 }),
    column("Under cut-off", (m) => (m.belowCutOff ? "Yes" : null), text, { priority: 3 }),
    column("By", (m) => m.createdByName, oneLine, { priority: 3 }),
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Board inventory"
        title="Trim"
        description={
          <>
            Offcuts reused at $0 on later jobs, pallet bases and shrouding. Tracked from{" "}
            {settings ? cutOffText(settings) : "the cut-off"}; smaller lots go on the trim rack and
            are never counted.{" "}
            <Link to="/stock/board-trace" className="text-primary hover:underline">
              Trace a board PO
            </Link>
          </>
        }
        actions={
          <>
            {canCall("setTrimSettings") && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <SettingsIcon />
                Cut-off
              </Button>
            )}
            {canCall("addTrimLot") && (
              <Button variant="outline" onClick={() => setAdding(true)}>
                <PlusIcon />
                Add trim
              </Button>
            )}
            {canCall("moveToTrim") && can("stock.adjust") && (
              <Button onClick={() => setMoving({ kind: "stock" })}>
                <ScissorsIcon />
                Move stock board to trim
              </Button>
            )}
          </>
        }
      />
      <Panel
        title="Trim in stock"
        description="Each size and grade, by the PO the sheets were first bought on. All at $0."
      >
        <QueryView atom={boardLotsAtom({ trimOnly: true })}>
          {(lots) => (
            <DataTable
              rows={lots}
              exportAs="trim"
              columns={lotColumns}
              rowKey={(l) => `${l.partId}-${l.poRef ?? ""}-${l.worksOrderNo ?? ""}`}
              empty="No trim tracked. Move a job's leftovers to trim from the job, or stock board here; add trim that was never in RL One with Add trim."
            />
          )}
        </QueryView>
      </Panel>
      <Panel
        title="Trim history"
        description="Moves to trim and lots added by hand. A job's leftovers keep their cost on the job; stock board moved to trim is written off."
      >
        <QueryView atom={trimMovesAtom()}>
          {(moves) => (
            <DataTable
              rows={moves}
              exportAs="trim-moves"
              columns={moveColumns}
              rowKey={(m) => m.id}
              empty="Nothing moved or added to trim yet."
            />
          )}
        </QueryView>
      </Panel>
      <MoveToTrimDialog from={moving} onOpenChange={(open) => !open && setMoving(null)} />
      <AddTrimDialog open={adding} onOpenChange={setAdding} />
      <WarehouseUseDialog part={using} onOpenChange={(open) => !open && setUsing(null)} />
      {settings && (
        <DialogFor
          on={editing ? settings : null}
          onClose={() => setEditing(false)}
          className="gap-0 p-0 sm:max-w-[440px]"
        >
          {(shown) => <TrimSettingsBody settings={shown} onDone={() => setEditing(false)} />}
        </DialogFor>
      )}
    </Page>
  );
}

/** The cut-off: sheets, and the smallest sheet big enough to make a box (blank = none). */
function TrimSettingsBody({
  settings,
  onDone,
}: {
  readonly settings: TrimSettings;
  readonly onDone: () => void;
}) {
  const save = useSave(setTrimSettingsAtom, [stockKey], stockErrors);
  const [minSheets, setMinSheets] = useState(String(settings.minSheets));
  const typed = (sixteenths: number | null) => (sixteenths === null ? "" : inchText(sixteenths));
  const [width, setWidth] = useState(typed(settings.minWidth16ths));
  const [length, setLength] = useState(typed(settings.minLength16ths));

  const submit = async () => {
    const sheets = Number(minSheets);
    if (!Number.isInteger(sheets) || sheets < 1)
      return save.refuse("Sheets is a whole number from 1.");
    const w = width.trim() === "" ? null : inchesTo16ths(width);
    const l = length.trim() === "" ? null : inchesTo16ths(length);
    if (width.trim() !== "" && w === null)
      return save.refuse("Enter the width in inches, or leave it blank.");
    if (length.trim() !== "" && l === null)
      return save.refuse("Enter the length in inches, or leave it blank.");
    const saved = await save.run({ minSheets: sheets, minWidth16ths: w, minLength16ths: l });
    if (!saved) return;
    toast.success("Trim cut-off saved", { description: cutOffText(saved.value) });
    onDone();
  };

  return (
    <form onSubmit={submits(submit)}>
      <DialogHead framed title="Trim cut-off">
        What is worth tracking. Smaller lots go on the trim rack, uncounted. It takes effect at
        once.
      </DialogHead>
      <div className="grid gap-5 px-6 py-5">
        <InputField
          id="trim-min-sheets"
          label="Sheets of one size and grade"
          inputMode="numeric"
          value={minSheets}
          onValue={setMinSheets}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            id="trim-min-width"
            label="Smallest width (in)"
            reads="size"
            inputMode="decimal"
            placeholder="No minimum"
            value={width}
            onValue={setWidth}
          />
          <InputField
            id="trim-min-length"
            label="Smallest length (in)"
            reads="size"
            inputMode="decimal"
            placeholder="No minimum"
            value={length}
            onValue={setLength}
          />
          <FieldDescription className="sm:col-span-2">
            Big enough to make a box. Either way round; blank checks no size.
          </FieldDescription>
        </div>
        <Refusal message={save.error} />
      </div>
      <DialogButtons framed onCancel={onDone} save="Save" disabled={save.busy} />
    </form>
  );
}
