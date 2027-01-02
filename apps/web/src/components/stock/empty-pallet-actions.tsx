import type { EmptyPalletChange, EmptyPalletSize } from "@rl-one/domain";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { fillColumn, OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { movementLabels } from "@/components/stock/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fillsBox } from "@/lib/fills-box";
import { formatDate, formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  addReusedPalletsAtom,
  emptyPalletHistoryAtom,
  emptyPalletKeys,
  takeOffEmptyPalletsAtom,
} from "@/rpc/empty-pallets";
import { useBoxes } from "./stock-form";
import { TightField, TightInput } from "./tight-fields";

/** Offered for taking pallets off; staff can type their own. */
const TAKE_OFF_REASONS = ["Broken", "Used in the warehouse", "Given away"] as const;

/** Add reused pallets, or take broken or used pallets off: one size, a number and a note. */
export type PalletAction = "reuse" | "takeOff";

/**
 * Add pallets that board or other deliveries came on and are kept (at no cost), or take broken
 * pallets, or pallets used otherwise, off the count with the reason.
 */
export function PalletActionDialog({
  action,
  sizes,
  initialCode,
  onOpenChange,
}: {
  readonly action: PalletAction | null;
  readonly sizes: ReadonlyArray<EmptyPalletSize>;
  readonly initialCode?: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={action} onClose={close} className="sm:max-w-[460px]">
      {(chosen) => (
        <PalletActionForm
          action={chosen}
          sizes={sizes.filter((s) => s.stocked && s.active)}
          initialCode={initialCode}
          onDone={close}
        />
      )}
    </DialogFor>
  );
}

function PalletActionForm({
  action,
  sizes,
  initialCode,
  onDone,
}: {
  readonly action: PalletAction;
  readonly sizes: ReadonlyArray<EmptyPalletSize>;
  readonly initialCode: string | undefined;
  readonly onDone: () => void;
}) {
  const reusing = action === "reuse";
  const addReused = useSave(addReusedPalletsAtom, emptyPalletKeys);
  const takeOff = useSave(takeOffEmptyPalletsAtom, emptyPalletKeys);
  const { busy, error, refuse } = reusing ? addReused : takeOff;
  const { values, put, box, pick } = useBoxes({
    code: initialCode ?? sizes[0]?.code ?? "",
    quantity: "",
    reason: reusing ? "" : (TAKE_OFF_REASONS[0] as string),
  });
  const size = sizes.find((s) => s.code === values.code);

  const save = async () => {
    if (!size) return refuse("Choose the pallet size");
    const quantity = Number(values.quantity.replace(/,/g, "").trim());
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return refuse("Enter a whole number of pallets above 0");
    }
    const reason = values.reason.trim();
    if (!reusing && reason === "") return refuse("Say why they come off");
    const of = { code: size.code, quantity };
    const saved = reusing
      ? await addReused.run({ ...of, ...(reason && { note: reason }) })
      : await takeOff.run({ ...of, reason });
    if (!saved) return;
    toast.success(
      `${saved.value.description}: ${formatInteger(saved.value.onHand)} on hand after ${
        reusing ? `adding ${quantity} reused` : `taking off ${quantity}`
      }`,
    );
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title={reusing ? "Add reused pallets" : "Take pallets off"}>
        {reusing
          ? "Pallets that board or other deliveries came on, kept to use again. They are added at no cost and need no PO."
          : "Broken pallets, or pallets used for anything but finished goods. Booking goods onto pallets takes those off by itself."}
      </DialogHead>
      <div className="grid gap-4 sm:grid-cols-2">
        <TightField
          label="Size"
          {...(size && { hint: `${formatInteger(size.onHand)} on hand now.` })}
        >
          {(id) => (
            <Choice
              {...pick("code")}
              options={sizes.map((s) => [s.code, s.description])}
              placeholder="Choose a size"
              id={id}
              className="w-full"
            />
          )}
        </TightField>
        <TightInput label="Pallets" inputMode="numeric" autoFocus {...box("quantity")} />
      </div>
      <TightField label={reusing ? "Note" : "Reason"}>
        {(id) => (
          <>
            {!reusing && (
              <div className="flex flex-wrap gap-1.5">
                {TAKE_OFF_REASONS.map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={values.reason === r ? "default" : "outline"}
                    className="h-7"
                    {...fillsBox}
                    onClick={() => put({ reason: r })}
                  >
                    {r}
                  </Button>
                ))}
              </div>
            )}
            <Input
              id={id}
              value={values.reason}
              autoComplete="off"
              placeholder={reusing ? "Optional, e.g. the board delivery" : "Why"}
              onChange={(e) => put({ reason: e.target.value })}
            />
          </>
        )}
      </TightField>
      <Refusal message={error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        save={reusing ? "Add reused" : "Take off"}
        disabled={busy || sizes.length === 0}
      />
    </form>
  );
}

const changeColumns: ReadonlyArray<Column<EmptyPalletChange>> = [
  { header: "When", cell: (c) => formatDate(c.at) },
  { header: "What", cell: (c) => movementLabels[c.type] ?? c.type },
  {
    header: "Details",
    cell: (c) => (
      <OneLine fill>{[c.reference, c.reason].filter((t) => t.trim() !== "").join(": ")}</OneLine>
    ),
    className: fillColumn,
    priority: 2,
  },
  { header: "Who", cell: (c) => <OneLine className="max-w-32">{c.byName}</OneLine>, priority: 1 },
  { header: "Was", cell: (c) => formatInteger(c.before), numeric: true },
  { header: "Now", cell: (c) => formatInteger(c.after), numeric: true },
];

/** A stocked size's changes, newest first: counts, pallets used and reused, receipts. */
export function PalletHistoryDialog({
  size,
  onOpenChange,
}: {
  readonly size: EmptyPalletSize | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogFor on={size} onClose={() => onOpenChange(false)} className="sm:max-w-[720px]">
      {(size) => (
        <div className="grid gap-4">
          <DialogHead title={`History of ${size.description}`}>
            Every change to the count, newest first: who, when, and what it was and is.
          </DialogHead>
          <QueryView atom={emptyPalletHistoryAtom(size.code)}>
            {(changes) => (
              <DataTable
                rows={changes}
                columns={changeColumns}
                rowKey={(c) => `${c.at.toISOString()}-${c.type}-${c.reference}`}
                empty="Nothing has changed this size's count yet."
              />
            )}
          </QueryView>
        </div>
      )}
    </DialogFor>
  );
}
