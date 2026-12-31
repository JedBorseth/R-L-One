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
import { JobLink, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { AddTrimDialog } from "@/components/stock/add-trim-dialog";
import { FormAlert } from "@/components/stock/form-alert";
import { MoveToTrimDialog, type TrimFrom } from "@/components/stock/move-to-trim-dialog";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { inchesTo16ths } from "@/components/stock/trim-fields";
import { WarehouseUseDialog, type WarehouseUsePart } from "@/components/stock/warehouse-use-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatMoney, formatNumber, qty } from "@/lib/format";
import { describePartNo, describeSheets, inchText } from "@/lib/units";
import {
  boardLotsAtom,
  moveTrimToRackAtom,
  setTrimSettingsAtom,
  stockKey,
  trimMovesAtom,
  trimSettingsAtom,
} from "@/rpc/stock";

/**
 * Board inventory › Trim (Trello #100; docs/departures.md, "Trim is reused at $0"): trim kept
 * by size and grade at $0, the cut-off for what is tracked, Move to trim, Add trim for sheets
 * that were never in RL One, and every move and added lot with what stock board written off
 * cost. Small lots go on the trim rack, uncounted.
 */
export const Route = createFileRoute("/_staff/stock/trim")({ component: TrimPage });

/** "50 sheets, from 24 × 36 in" */
const cutOffText = (s: TrimSettings) =>
  `${formatNumber(s.minSheets)} sheets of one size and grade${
    s.minWidth16ths !== null || s.minLength16ths !== null
      ? `, sheets from ${s.minWidth16ths === null ? "any" : inchText(s.minWidth16ths)} × ${
          s.minLength16ths === null ? "any" : inchText(s.minLength16ths)
        } in`
      : ""
  }`;

/** Where trim came from: "Job 1234", the stock board cut down, or "Added by hand". */
const cameFrom = (m: TrimMove) =>
  m.source === "added"
    ? "Added by hand"
    : m.fromWoNo !== null
      ? `Job ${m.fromWoNo}`
      : `Stock board ${describePartNo(m.fromPartNo ?? "")}`;

function TrimPage() {
  const { canCall, can } = useAccess();
  const seesCosts = can("costs.view");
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
        {
          description: "The count is cleared; rack trim is not counted.",
        },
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
    { header: "Sheets", cell: (l) => qty(l.sheets), numeric: true, sort: (l) => l.sheets },
    {
      header: "Held for",
      cell: (l) => (l.worksOrderNo === null ? "Free" : <JobLink woNo={l.worksOrderNo} />),
      sort: (l) => l.worksOrderNo,
      priority: 2,
    },
    {
      header: "In trim since",
      cell: (l) => formatDate(l.receivedAt),
      sort: (l) => l.receivedAt.toISOString(),
      priority: 2,
    },
    ...(canRack || canUse
      ? [
          {
            header: "",
            keep: true,
            cell: (l: BoardLot) =>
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
          },
        ]
      : []),
  ];

  const moveColumns: ReadonlyArray<Column<TrimMove>> = [
    { header: "When", cell: (m) => dateTime(m.createdAt), sort: (m) => m.createdAt.toISOString() },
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
    {
      header: "Board sheets",
      cell: (m) => (m.source === "stock" ? qty(m.fromQuantity) : "—"),
      numeric: true,
      sort: (m) => (m.source === "stock" ? m.fromQuantity : null),
      priority: 1,
    },
    {
      header: "Trim",
      cell: (m) => <PartLink partId={m.partId}>{describeSheets(m)}</PartLink>,
      sort: (m) => describeSheets(m),
    },
    { header: "Sheets", cell: (m) => qty(m.quantity), numeric: true, sort: (m) => m.quantity },
    { header: "PO", cell: (m) => poRefText(m.poRef), sort: (m) => m.poRef },
    ...(seesCosts
      ? [
          {
            header: "Written off",
            numeric: true,
            cell: (m: TrimMove) =>
              m.source === "stock" && m.writeOffValue !== null ? formatMoney(m.writeOffValue) : "—",
            sort: (m: TrimMove) => (m.source === "stock" ? m.writeOffValue : null),
          },
        ]
      : []),
    {
      header: "Reason",
      cell: (m) => <OneLine fill>{m.reason}</OneLine>,
      sort: (m) => m.reason,
      className: "w-full",
      priority: 2,
    },
    {
      header: "Under cut-off",
      cell: (m) => (m.belowCutOff ? "Yes" : "—"),
      sort: (m) => (m.belowCutOff ? "Yes" : null),
      priority: 3,
    },
    {
      header: "By",
      cell: (m) => <OneLine>{m.createdByName}</OneLine>,
      sort: (m) => m.createdByName,
      priority: 3,
    },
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
        <TrimSettingsDialog open={editing} settings={settings} onOpenChange={setEditing} />
      )}
    </Page>
  );
}

/** The cut-off: sheets, and the smallest sheet big enough to make a box (blank = none). */
function TrimSettingsDialog({
  open,
  settings,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly settings: TrimSettings;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[440px]">
        {open && <TrimSettingsBody settings={settings} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TrimSettingsBody({
  settings,
  onDone,
}: {
  readonly settings: TrimSettings;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setTrimSettingsAtom, { mode: "promiseExit" });
  const [minSheets, setMinSheets] = useState(String(settings.minSheets));
  const [width, setWidth] = useState(
    settings.minWidth16ths === null ? "" : inchText(settings.minWidth16ths),
  );
  const [length, setLength] = useState(
    settings.minLength16ths === null ? "" : inchText(settings.minLength16ths),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    const sheets = Number(minSheets);
    if (!Number.isInteger(sheets) || sheets < 1)
      return setError("Sheets is a whole number from 1.");
    const w = width.trim() === "" ? null : inchesTo16ths(width);
    const l = length.trim() === "" ? null : inchesTo16ths(length);
    if (width.trim() !== "" && w === null)
      return setError("Enter the width in inches, or leave it blank.");
    if (length.trim() !== "" && l === null)
      return setError("Enter the length in inches, or leave it blank.");
    setSaving(true);
    const exit = await save({
      payload: { minSheets: sheets, minWidth16ths: w, minLength16ths: l },
      reactivityKeys: [stockKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Trim cut-off saved", { description: cutOffText(exit.value) });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Trim cut-off</DialogTitle>
        <DialogDescription>
          What is worth tracking. Smaller lots go on the trim rack, uncounted. It takes effect at
          once.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <Field>
          <FieldLabel htmlFor="trim-min-sheets">Sheets of one size and grade</FieldLabel>
          <Input
            id="trim-min-sheets"
            inputMode="numeric"
            value={minSheets}
            onChange={(e) => setMinSheets(e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="trim-min-width">Smallest width (in)</FieldLabel>
            <Input
              reads="size"
              id="trim-min-width"
              inputMode="decimal"
              placeholder="No minimum"
              value={width}
              onChange={(e) => setWidth(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="trim-min-length">Smallest length (in)</FieldLabel>
            <Input
              reads="size"
              id="trim-min-length"
              inputMode="decimal"
              placeholder="No minimum"
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
          </Field>
          <FieldDescription className="sm:col-span-2">
            Big enough to make a box. Either way round; blank checks no size.
          </FieldDescription>
        </div>
        <FormAlert message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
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
