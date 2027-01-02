import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  IsoDate,
  isShortBeyondTolerance,
  isSizeSearched,
  LB_PER_TON,
  type MaterialStockLine,
  type PurchasablePart,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type ReferenceCode,
  type StockPart,
  sheetFt2Of,
  sizedFinder,
  sizeSearch,
  type Tooling,
  type ToolingLineInput,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  BanIcon,
  CheckCheckIcon,
  EllipsisIcon,
  Loader2Icon,
  PencilIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { PartNo } from "@/components/stock/part-no";
import { formatTons, isRoll } from "@/components/stock/roll-figures";
import { MsfInput, StockSheetLineReview } from "@/components/stock/stock-board-review";
import { useDieTypeOptions } from "@/components/tooling/die-types";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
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
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { cadTwin } from "@/lib/price-twin";
import { openedWith, sameValue } from "@/lib/shared-edit";
import { boardSheetOf, describePart, pricedByTheCount, purchaseUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import {
  addPurchaseOrderLineAtom,
  cancelPurchaseOrderLineAtom,
  completePurchaseOrderLineAtom,
  purchasablePartsAtom,
  purchasingKey,
  updatePurchaseOrderLineAtom,
} from "@/rpc/purchasing";
import { partsOfKindAtom, stockKey, unitCodesAtom } from "@/rpc/stock";
import { toolingListAtom } from "@/rpc/tooling";
import { RlOneClient } from "@/rpc-client";
import { FieldWarning } from "./field-warning";
import { withMillScoresLabel } from "./mill-scores";
import { afterRunText } from "./order-checks";
import { useBoardRunsOn } from "./use-board-runs-on";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const NUMBER = /^\s*\d+(\.\d+)?\s*$/;

/**
 * The PO types lines are added to by hand here: sundries, stocked products, board (stock
 * sheets) and tooling (dies and plates). Job board comes from Board to order and back-to-back
 * lines from the sales order, but every line, of any PO, can be edited, completed or cancelled.
 */
export const entersLines = (order: PurchaseOrder) =>
  order.type === "sundry" ||
  order.type === "stocked_product" ||
  order.type === "board" ||
  order.type === "tooling";

/** What a line is, which decides the fields its form shows. */
type LineKind = "sundry" | "product" | "board" | "roll" | "tooling";

const kindOf = (order: PurchaseOrder, line?: PurchaseOrderLine): LineKind =>
  line?.priceBasis === "per_ton"
    ? "roll"
    : line?.priceBasis === "per_msf" || (!line && order.type === "board")
      ? "board"
      : order.type === "tooling" || (line?.tooling ?? null) !== null
        ? "tooling"
        : order.type === "sundry"
          ? "sundry"
          : "product";

/**
 * What a tooling line buys: a new die, new plates, a replacement or spare for one, or a repair
 * of one (Trello card 105).
 */
type ToolChoice =
  | "new_die"
  | "new_plate"
  | "replace_die"
  | "replace_plate"
  | "repair_die"
  | "repair_plate";

const toolChoiceLabels: Record<ToolChoice, string> = {
  new_die: "New cutting die",
  new_plate: "New print plates",
  replace_die: "Replacement or spare die",
  replace_plate: "Replacement or spare plates",
  repair_die: "Repair of a die",
  repair_plate: "Repair of plates",
};

/** A choice that names a tool in the register: a replacement, spare or repair. */
const namesTool = (c: ToolChoice) => c.startsWith("replace") || c.startsWith("repair");

/** Comma- or space-separated words, trimmed, blanks dropped. */
const listOf = (text: string, split: RegExp) =>
  text
    .split(split)
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** What the line form edits; strings throughout so every input stays controlled. */
interface Draft {
  description: string;
  quantity: string;
  unitCode: string;
  price: string;
  discountPct: string;
  dueOn: string;
  expenseDepartment: string;
  expenseCostCentre: string;
  expenseNominal: string;
  packSize: string;
  supplierRef: string;
  toolChoice: ToolChoice;
  /** The register record a replacement or spare is for; "" for none picked. */
  toolingId: string;
  toolNumber: string;
  dieType: string;
  colours: string;
  specNos: string;
  /** What the maker needs to know (Trello card 114): number up, sizes in inches, board. */
  numberUp: string;
  width: string;
  length: string;
  sheetWidth: string;
  sheetLength: string;
  board: string;
  /** Board lines: the job the sheets are for; "" for stock sheets. */
  job: string;
}

/** Sixteenths as inches to edit; "" for none. */
const inchesOf = (sixteenths: number | undefined) =>
  sixteenths !== undefined && sixteenths > 0 ? inchesText(sixteenths / 16) : "";

/** Inches as typed ("48 1/2", "48.5") to whole sixteenths; blank is 0, unreadable undefined. */
const toSixteenths = (value: string): number | undefined => {
  if (value.trim() === "") return 0;
  const inches = parseInches(value);
  return Number.isFinite(inches) && inches >= 0 ? Math.round(inches * 16) : undefined;
};

const draftOf = (line?: PurchaseOrderLine): Draft => ({
  description: line?.description ?? "",
  quantity: line ? String(line.quantity) : "",
  unitCode: line?.unitCode ?? "EAC",
  price: line?.price === null || line === undefined ? "" : String(line.price),
  discountPct: line && line.discountPct > 0 ? String(line.discountPct) : "",
  dueOn: line?.dueOn ?? "",
  expenseDepartment: line?.expenseDepartment ?? "",
  expenseCostCentre: line?.expenseCostCentre ?? "",
  expenseNominal: line?.expenseNominal ?? "",
  packSize: line?.packSize === null || line === undefined ? "" : String(line.packSize),
  supplierRef: line?.supplierRef ?? "",
  toolChoice: !line?.tooling
    ? "new_die"
    : `${line.tooling.repair ? "repair" : line.tooling.toolingId !== null ? "replace" : "new"}_${line.tooling.kind}`,
  toolingId:
    line?.tooling?.toolingId === null || !line?.tooling ? "" : String(line.tooling.toolingId),
  toolNumber: line?.tooling?.number ?? "",
  dieType: line?.tooling?.dieType ?? "",
  colours: line?.tooling?.colours.join(", ") ?? "",
  specNos: line?.tooling?.specNos.join(", ") ?? "",
  numberUp: line?.tooling && line.tooling.numberUp > 0 ? String(line.tooling.numberUp) : "",
  width: inchesOf(line?.tooling?.width16ths),
  length: inchesOf(line?.tooling?.length16ths),
  sheetWidth: inchesOf(line?.tooling?.sheetWidth16ths),
  sheetLength: inchesOf(line?.tooling?.sheetLength16ths),
  board: line?.tooling?.board ?? "",
  job: line === undefined || line.worksOrderNo === null ? "" : String(line.worksOrderNo),
});

/** What a line still being added has none of. */
const NO_LINE: Partial<PurchaseOrderLine> = {};

/** The form's fields each saved field is worked out from. */
const FROM_DRAFT = {
  description: ["description"],
  quantity: ["quantity"],
  unitCode: ["unitCode"],
  price: ["price"],
  discountPct: ["discountPct"],
  dueOn: ["dueOn"],
  expenseDepartment: ["expenseDepartment"],
  expenseCostCentre: ["expenseCostCentre"],
  expenseNominal: ["expenseNominal"],
  packSize: ["packSize"],
  supplierRef: ["supplierRef"],
  worksOrderNo: ["job"],
  withMillScores: ["withMillScores"],
  tooling: [
    "toolChoice",
    "toolingId",
    "toolNumber",
    "dieType",
    "colours",
    "specNos",
    "numberUp",
    "width",
    "length",
    "sheetWidth",
    "sheetLength",
    "board",
  ],
} as const satisfies Record<string, ReadonlyArray<keyof Draft | "withMillScores">>;

const asTyped = (name: string) => ({ name, show: (text: string) => text });
/** The form's fields as the notice about a colleague's change names them. */
const DRAFT_FIELDS = {
  description: asTyped("Description"),
  quantity: asTyped("Quantity"),
  unitCode: asTyped("Unit"),
  price: asTyped("Price"),
  discountPct: asTyped("Discount"),
  dueOn: { name: "Due date", show: (day: string) => (day === "" ? "" : formatDate(day)) },
  expenseDepartment: asTyped("Department"),
  expenseCostCentre: asTyped("Cost centre"),
  expenseNominal: asTyped("Nominal code"),
  packSize: asTyped("Pack size"),
  supplierRef: asTyped("Supplier ref"),
  toolChoice: { name: "What it buys" },
  toolingId: { name: "The die or plates it is for" },
  toolNumber: asTyped("Die or plate number"),
  dieType: asTyped("Die type"),
  colours: asTyped("Colours"),
  specNos: asTyped("Items"),
  numberUp: asTyped("Number up"),
  width: asTyped("Width"),
  length: asTyped("Length"),
  sheetWidth: asTyped("Sheet width"),
  sheetLength: asTyped("Sheet length"),
  board: asTyped("Board"),
  job: asTyped("Job"),
  withMillScores: { name: "Mill scores" },
};

/** A tagged error's fields from a failed exit. */
const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? (Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
        | ({ readonly _tag: string } & Record<string, unknown>)
        | undefined)
    : undefined;

/** "Add line" on a sundry, stocked-product or board PO. */
export function AddPoLineDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add line</DialogTitle>
          <DialogDescription>
            {order.type === "sundry"
              ? "A non-stocked item, coded to the expense it is charged to."
              : order.type === "tooling"
                ? "A steel die or a set of print plates: new, or a replacement or spare for one in the register. When it comes in it goes in the register and onto its items."
                : order.type === "board"
                  ? "Board sheets, priced per MSF. Leave the price blank for the supplier's price for the grade and area."
                  : "A bought-in product for stock. Its price comes from the supplier's price on file."}
          </DialogDescription>
        </DialogHeader>
        {open && <LineForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** Edit, complete and cancel on a line of any PO. */
export function PoLineActions({
  order,
  line,
}: {
  readonly order: PurchaseOrder;
  readonly line: PurchaseOrderLine;
}) {
  const [dialog, setDialog] = useState<"edit" | "job" | "complete" | "cancel" | null>(null);
  const close = (open: boolean) => !open && setDialog(null);
  const { canCall } = useAccess();
  const live = line.status === "open" || line.status === "part_received";
  // A printed PO is locked: its lines can still be completed or cancelled, not edited.
  const locked = order.printedAt !== null;
  // The job a sundry is bought for is ours alone, so it can change on a locked PO too.
  const jobOnly =
    locked &&
    order.type === "sundry" &&
    line.partId === null &&
    line.jobOperationId === null &&
    canCall("updatePurchaseOrderLine");
  if (line.status === "cancelled" || (locked && !live && !jobOnly)) return null;
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for line ${line.lineNo}`}
            title="Line actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {!locked && (
            <DropdownMenuItem onSelect={() => setDialog("edit")}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {jobOnly && (
            <DropdownMenuItem onSelect={() => setDialog("job")}>
              <PencilIcon />
              {line.worksOrderNo === null ? "Name a job" : "Change job"}
            </DropdownMenuItem>
          )}
          {live && (
            <DropdownMenuItem onSelect={() => setDialog("complete")}>
              <CheckCheckIcon />
              Complete
            </DropdownMenuItem>
          )}
          {live && line.receivedQty === 0 && (
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("cancel")}>
              <BanIcon />
              Cancel line
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "edit"} onOpenChange={close}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit line {line.lineNo}</DialogTitle>
            <DialogDescription>{line.partNo ?? line.description}</DialogDescription>
          </DialogHeader>
          {dialog === "edit" && (
            <LineForm order={order} line={line} onDone={() => setDialog(null)} />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "job"} onOpenChange={close}>
        <DialogContent className="sm:max-w-sm">
          {dialog === "job" && <JobOfLine line={line} onDone={() => setDialog(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "complete" || dialog === "cancel"} onOpenChange={close}>
        <DialogContent className="sm:max-w-sm">
          {(dialog === "complete" || dialog === "cancel") && (
            <CloseLine
              line={line}
              toCustomer={order.deliverTo === "customer"}
              action={dialog}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The job a sundry is bought for, on a PO the supplier already has. */
function JobOfLine({
  line,
  onDone,
}: {
  readonly line: PurchaseOrderLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updatePurchaseOrderLineAtom, { mode: "promiseExit" });
  /** The job the form opened with; undefined once a save was refused: then the line's as it is. */
  const [opened, setOpened] = useState<number | null | undefined>(line.worksOrderNo);
  const was = opened === undefined ? line.worksOrderNo : opened;
  const [job, setJob] = useState(was === null ? "" : String(was));
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);
  const changed = job.trim() !== (was === null ? "" : String(was));
  useDirtyDialog(changed);
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const typed = job.trim();
        if (typed !== "" && !/^\d+$/.test(typed)) {
          return setError("Enter the job number, or leave it blank for none.");
        }
        setBusy(true);
        const exit = await update({
          payload: {
            id: line.id,
            worksOrderNo: typed === "" ? null : Number(typed),
            opened: { worksOrderNo: was },
          },
          reactivityKeys: [purchasingKey, productionKey],
        });
        setBusy(false);
        const message = describeExit(exit);
        if (message) {
          // Fetched again, so saving a second time is a choice made knowing what it says now.
          noteLiveChange();
          setOpened(undefined);
          return setError(message);
        }
        toast.success(`Line ${line.lineNo} saved`);
        onDone();
      }}
    >
      <DialogHeader>
        <DialogTitle>Job for line {line.lineNo}</DialogTitle>
        <DialogDescription>
          The supplier doesn't see this, so the PO stays locked and needn't be sent again.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={id}>Job</FieldLabel>
        <Input
          reads="text"
          id={id}
          inputMode="numeric"
          autoComplete="off"
          placeholder="None"
          value={job}
          onChange={(e) => setJob(e.target.value)}
        />
        <FieldDescription>
          What is received on the line adds to this job's cost. Blank takes it off the job.
        </FieldDescription>
      </Field>
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" disabled={busy || !changed}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

function CloseLine({
  line,
  toCustomer,
  action,
  onDone,
}: {
  /** The supplier delivers this PO to the customer. */
  readonly toCustomer: boolean;
  readonly line: PurchaseOrderLine;
  readonly action: "complete" | "cancel";
  readonly onDone: () => void;
}) {
  const complete = useAtomSet(completePurchaseOrderLineAtom, { mode: "promiseExit" });
  const cancel = useAtomSet(cancelPurchaseOrderLineAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // More than the usual tolerance short: the supplier may still owe the rest, or not.
  const missing = Math.max(line.quantity - line.receivedQty, 0);
  const isShort =
    action === "complete" &&
    line.receivedQty > 0 &&
    isShortBeyondTolerance(line.quantity, line.receivedQty);
  const [askForRest, setAskForRest] = useState(false);
  const askId = useId();
  const run = async () => {
    setBusy(true);
    const reactivityKeys = [purchasingKey];
    const exit =
      action === "complete"
        ? await complete({ payload: { id: line.id, askForRest }, reactivityKeys })
        : await cancel({ payload: { id: line.id }, reactivityKeys });
    setBusy(false);
    const message = describeExit(exit);
    if (message) return setError(message);
    toast.success(`Line ${line.lineNo} ${action === "complete" ? "completed" : "cancelled"}`);
    onDone();
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {action === "complete" ? "Complete" : "Cancel"} line {line.lineNo}?
        </DialogTitle>
        <DialogDescription>
          {action === "complete"
            ? `Nothing more is expected on it; what is still outstanding is closed.${
                toCustomer
                  ? " If the supplier delivered it straight to the customer, use Receive goods instead: that closes the line and leaves a receipt for the supplier's invoice."
                  : ""
              }`
            : "The line is struck off the order. Nothing has been received on it."}
        </DialogDescription>
      </DialogHeader>
      {isShort && (
        <div className="flex items-start gap-3">
          <Checkbox
            id={askId}
            className="mt-0.5"
            checked={askForRest}
            onCheckedChange={(checked) => setAskForRest(checked === true)}
          />
          <div className="grid gap-0.5">
            <Label htmlFor={askId}>
              Ask the supplier for the{" "}
              {isRoll(line)
                ? formatTons(missing / LB_PER_TON)
                : `${formatNumber(missing)} ${purchaseUnit(line)}`}{" "}
              that didn't come
            </Label>
            <p className="text-muted-foreground text-sm">
              Puts it on the supplier follow-ups. Leave it off when you no longer want the rest.
            </p>
          </div>
        </div>
      )}
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Back
        </Button>
        <Button
          type="button"
          variant={action === "cancel" ? "destructive" : "default"}
          disabled={busy}
          onClick={run}
        >
          {action === "complete" ? "Complete line" : "Cancel line"}
        </Button>
      </DialogFooter>
    </>
  );
}

function LineForm({
  order,
  line,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly line?: PurchaseOrderLine;
  readonly onDone: () => void;
}) {
  const ids = {
    description: useId(),
    quantity: useId(),
    msf: useId(),
    unit: useId(),
    price: useId(),
    discount: useId(),
    due: useId(),
    dept: useId(),
    cc: useId(),
    nominal: useId(),
    pack: useId(),
    ref: useId(),
    older: useId(),
    millScores: useId(),
    tool: useId(),
    toolRecord: useId(),
    toolNumber: useId(),
    dieType: useId(),
    colours: useId(),
    items: useId(),
    numberUp: useId(),
    width: useId(),
    length: useId(),
    sheetWidth: useId(),
    sheetLength: useId(),
    board: useId(),
    job: useId(),
  };
  const showCosts = useAccess().can("costs.view");
  const add = useAtomSet(addPurchaseOrderLineAtom, { mode: "promiseExit" });
  const update = useAtomSet(updatePurchaseOrderLineAtom, { mode: "promiseExit" });
  const units = AsyncResult.getOrElse(
    useAtomValue(unitCodesAtom),
    () => [] as ReadonlyArray<ReferenceCode>,
  );
  const kind = kindOf(order, line);
  const sundry = kind === "sundry";
  const product = kind === "product";
  const tooling = kind === "tooling";
  /** Sundry and tooling lines carry a description, a discount and expense coding. */
  const coded = sundry || tooling;
  /** A die or plates that came in already stay as they are: their record is in the register. */
  const toolFixed = line !== undefined && line.receivedQty > 0;
  /** Board and roll lines keep their own unit (sheets, pounds). */
  const fixedUnit = kind === "board" || kind === "roll";
  /** Board sheets, and a sundry that isn't stocked, can name the job they are for. */
  const forJob = kind === "board" || (sundry && (line === undefined || line.partId === null));
  const [draft, setDraft] = useState<Draft>(() => draftOf(line));
  const [part, setPart] = useState<PurchasablePart | null>(null);
  const [board, setBoard] = useState<StockPart | null>(null);
  /** The price a stock sheet line takes when the supplier's breaks count the whole order. */
  const [orderPrice, setOrderPrice] = useState<number | null>(null);
  const currency = useCadRates().buying(order);
  const onOrderPrice = useCallback((price: number | null) => setOrderPrice(price), []);
  const [acceptOlder, setAcceptOlder] = useState(false);
  /** A board line for a job whose item has mill scores: order with them, or plain. */
  const millScores = line?.millScores16ths ?? [];
  const [withMillScores, setWithMillScores] = useState(line?.withMillScores ?? true);
  const values = { ...draft, withMillScores };
  const edit = useSharedEdit<Partial<PurchaseOrderLine>, typeof values>({
    record: line ?? NO_LINE,
    valuesOf: (l) => ({
      ...draftOf(l === NO_LINE ? undefined : (l as PurchaseOrderLine)),
      withMillScores: l.withMillScores ?? true,
    }),
    values,
    onValues: ({ withMillScores: scores, ...theirs }) => {
      if (scores !== undefined) setWithMillScores(scores);
      setDraft((d) => ({ ...d, ...theirs }));
    },
    fields: DRAFT_FIELDS,
  });
  useDirtyDialog(part !== null || board !== null || edit.dirty);
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const older = part?.specNo != null && (part.versionNo ?? 0) < (part.latestVersionNo ?? 0);
  /** Board for a job: when it runs, as the PO's page has it, or for the job typed now. */
  const typedJob = /^\d{1,9}$/.test(draft.job.trim()) ? Number(draft.job.trim()) : null;
  const sameJob = line !== undefined && typedJob === line.worksOrderNo;
  const typedJobRuns = useBoardRunsOn(kind === "board" && !sameJob ? typedJob : null);
  /** Expected on a day of its own, whatever the due date says: the PO's page warns of that day. */
  const etaApart = line !== undefined && line.expectedOn !== line.dueOn;
  const runsOn =
    kind !== "board" || etaApart ? null : sameJob ? (line.runsOn ?? null) : typedJobRuns;

  const pick = (p: PurchasablePart) => {
    setPart(p);
    setAcceptOlder(false);
    set({
      unitCode: p.supplierUnitCode ?? p.unitCode,
      price: p.supplierPrice === null ? "" : String(p.supplierPrice),
      packSize: p.packSize === null ? "" : String(p.packSize),
      supplierRef: p.supplierRef,
    });
  };

  const submit = async () => {
    setError(null);
    if (!line && product && !part) return setError("Choose the product.");
    if (!line && kind === "board" && !board) return setError("Choose the board.");
    if (sundry && draft.description.trim() === "") return setError("Describe the item.");
    const toolKind = draft.toolChoice.endsWith("die") ? "die" : "plate";
    const replacing = namesTool(draft.toolChoice);
    const repairing = draft.toolChoice.startsWith("repair");
    const colours = listOf(draft.colours, /[,;]/);
    if (tooling && !toolFixed) {
      if (replacing && draft.toolingId === "") {
        return setError(
          `Choose the ${toolKind === "die" ? "die" : "plates"} it ${repairing ? "repairs" : "replaces"}.`,
        );
      }
      if (colours.length > 6) return setError("A plate set has at most six colours.");
      if (draft.numberUp.trim() !== "" && !/^\d{1,4}$/.test(draft.numberUp.trim())) {
        return setError("Enter the number up as a whole number, or leave it blank.");
      }
      const sizes = [draft.width, draft.length, draft.sheetWidth, draft.sheetLength];
      if (sizes.some((v) => toSixteenths(v) === undefined)) {
        return setError("Enter sizes in inches, e.g. 48.5 or 48 1/2, or leave them blank.");
      }
    }
    const toolingInput: ToolingLineInput | undefined =
      tooling && !toolFixed
        ? {
            kind: toolKind,
            toolingId: replacing ? Number(draft.toolingId) : null,
            repair: repairing,
            ...(replacing ? {} : { number: draft.toolNumber.trim() }),
            ...(toolKind === "die"
              ? { dieType: draft.dieType === "" ? null : draft.dieType }
              : { colours }),
            specNos: listOf(draft.specNos, /[\s,;]+/).map((s) => s.toUpperCase()),
            needIds: line?.tooling?.needIds ?? [],
            // A repair is the tool as it is: nothing new to tell the maker.
            ...(repairing
              ? {}
              : {
                  numberUp: toolKind === "die" ? Number(draft.numberUp.trim() || "0") : 0,
                  width16ths: toSixteenths(draft.width) ?? 0,
                  length16ths: toSixteenths(draft.length) ?? 0,
                  sheetWidth16ths: toolKind === "die" ? (toSixteenths(draft.sheetWidth) ?? 0) : 0,
                  sheetLength16ths: toolKind === "die" ? (toSixteenths(draft.sheetLength) ?? 0) : 0,
                  board: toolKind === "die" ? draft.board.trim() : "",
                }),
          }
        : undefined;
    if (!NUMBER.test(draft.quantity) || !(Number(draft.quantity) > 0)) {
      return setError("Enter the quantity to order.");
    }
    if (kind === "board" && !Number.isInteger(Number(draft.quantity))) {
      return setError("Enter a whole number of sheets.");
    }
    if (showCosts && line && line.price !== null && draft.price.trim() === "") {
      return setError("Enter the price, or 0 for none.");
    }
    for (const [label, value] of [
      ["price", draft.price],
      ["discount", draft.discountPct],
      ["pack size", draft.packSize],
    ] as const) {
      if (value.trim() !== "" && !NUMBER.test(value))
        return setError(`Enter the ${label} as a number.`);
    }
    const job = draft.job.trim();
    if (forJob && job !== "" && !/^\d+$/.test(job)) {
      return setError(
        `Enter the job number, or leave it blank for ${sundry ? "none" : "stock sheets"}.`,
      );
    }
    const worksOrderNo = job === "" ? null : Number(job);
    if (older && !acceptOlder) {
      return setError("Order the latest version, or tick to order this one anyway.");
    }
    const quantity = Number(draft.quantity);
    const common = {
      // A complete line keeps its quantity unless it changes (which needs a reopen).
      ...(!line || quantity !== line.quantity ? { quantity } : {}),
      ...(fixedUnit ? {} : { unitCode: draft.unitCode }),
      ...(showCosts && draft.price.trim() !== ""
        ? { price: Number(draft.price) }
        : showCosts && !line && orderPrice !== null
          ? { price: orderPrice }
          : {}),
      ...(draft.dueOn ? { dueOn: toIsoDate(draft.dueOn) } : {}),
    };
    const coding = coded
      ? {
          // A tooling line left blank takes a description from what it buys.
          ...(sundry || draft.description.trim() !== ""
            ? { description: draft.description.trim() }
            : {}),
          ...(toolingInput ? { tooling: toolingInput } : {}),
          ...(draft.discountPct.trim()
            ? { discountPct: Number(draft.discountPct) }
            : line && line.discountPct > 0
              ? { discountPct: 0 }
              : {}),
          expenseDepartment: draft.expenseDepartment.trim(),
          expenseCostCentre: draft.expenseCostCentre.trim(),
          // Blank on a new line takes the supplier's default nominal code.
          ...(draft.expenseNominal.trim() || line
            ? { expenseNominal: draft.expenseNominal.trim() }
            : {}),
        }
      : product
        ? {
            supplierRef: draft.supplierRef.trim(),
            ...(draft.packSize.trim() ? { packSize: Number(draft.packSize) } : {}),
          }
        : {};
    setBusy(true);
    // Only what was changed, so a colleague's change made meanwhile stays.
    const all = {
      ...common,
      ...coding,
      ...(line?.dueOn && !draft.dueOn ? { dueOn: null } : {}),
      ...(product && !draft.packSize.trim() && line?.packSize !== null ? { packSize: null } : {}),
      ...(millScores.length > 0 ? { withMillScores } : {}),
      ...(forJob ? { worksOrderNo } : {}),
    };
    const saved = (Object.keys(all) as Array<keyof typeof FROM_DRAFT>).filter((key) =>
      FROM_DRAFT[key].some((field) => !sameValue(values[field], edit.base[field])),
    );
    const exit = line
      ? await update({
          payload: {
            id: line.id,
            ...Object.fromEntries(
              Object.entries(all).filter(([key]) => (saved as ReadonlyArray<string>).includes(key)),
            ),
            ...(line.status === "complete" && quantity !== line.quantity ? { reopen: true } : {}),
            opened: openedWith(edit.opened, saved),
          },
          reactivityKeys: [purchasingKey],
        })
      : await add({
          payload: {
            poNo: order.poNo,
            line: {
              ...common,
              quantity,
              ...coding,
              ...(part ? { partId: part.partId } : {}),
              ...(board ? { partId: board.id } : {}),
              ...(forJob && worksOrderNo !== null ? { worksOrderNo } : {}),
              ...(older && acceptOlder ? { acceptOlderVersion: true } : {}),
            },
          },
          reactivityKeys: [purchasingKey],
        });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(line ? `Line ${line.lineNo} saved` : `Line ${exit.value.lineNo} added`);
      onDone();
      return;
    }
    if (line) edit.refused();
    const failure = failureOf(exit);
    setError(
      failure?._tag === "NotLatestSpecVersion"
        ? `${String(failure.message)}. Order the latest version, or tick to order this one anyway.`
        : describeExit(exit),
    );
  };

  // A unit the list no longer has still shows, by its code alone.
  const unitOptions: ReadonlyArray<Pick<ReferenceCode, "code" | "description">> = units.some(
    (u) => u.code === draft.unitCode,
  )
    ? unitsOnce(units, draft.unitCode)
    : [...unitsOnce(units), { code: draft.unitCode, description: "" }];

  const priceLabel = kind === "board" ? "Price / MSF" : kind === "roll" ? "Price / ton" : "Price";
  const quantityLabel =
    kind === "board" ? "Sheets" : kind === "roll" ? "Quantity (lb)" : "Quantity";

  return (
    <div className="grid min-w-0 gap-5">
      {tooling && <ToolingFields ids={ids} draft={draft} set={set} fixed={toolFixed} line={line} />}
      {!coded &&
        (line ? (
          <div className="text-sm">
            <span className="text-muted-foreground">
              {kind === "board" ? "Board " : kind === "roll" ? "Roll " : "Product "}
            </span>
            {line.partNo !== null && kind === "board" ? (
              <PartNo partNo={line.partNo} inline />
            ) : (
              <span className="font-mono">{line.partNo}</span>
            )}
            {line.worksOrderNo !== null && (
              <span className="text-muted-foreground"> · for job {line.worksOrderNo}</span>
            )}
          </div>
        ) : kind === "board" ? (
          <BoardPicker selected={board} onPick={setBoard} />
        ) : (
          <PartPicker supplierCode={order.supplierCode} selected={part} onPick={pick} />
        ))}
      {millScores.length > 0 && (
        <div className="grid gap-1 text-sm">
          <div className="flex items-center gap-2">
            <Checkbox
              id={ids.millScores}
              checked={withMillScores}
              onCheckedChange={(c) => setWithMillScores(c === true)}
            />
            <label htmlFor={ids.millScores}>{withMillScoresLabel(millScores)}</label>
          </div>
          <p className="text-muted-foreground pl-6 text-xs">
            The item's mill scores, printed on the PO. Untick to order plain sheets: the PO then
            says "No mill scores".
          </p>
        </div>
      )}
      {older && (
        <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm">
          <div className="flex items-start gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              {itemNumber(part.specNo, part.versionNo)} is not the latest version:{" "}
              {itemNumber(part.specNo, part.latestVersionNo)} is. Order the latest instead?
            </span>
          </div>
          <div className="flex items-center gap-2 pl-6">
            <Checkbox
              id={ids.older}
              checked={acceptOlder}
              onCheckedChange={(c) => setAcceptOlder(c === true)}
            />
            <label htmlFor={ids.older}>
              Order {itemNumber(part.specNo, part.versionNo)} anyway
            </label>
          </div>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-6">
        {coded && (
          <Field className="sm:col-span-6">
            <FieldLabel htmlFor={ids.description}>Description</FieldLabel>
            <Input
              id={ids.description}
              autoComplete="off"
              autoFocus={sundry}
              placeholder={tooling ? "Blank: from what it buys" : undefined}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Field>
        )}
        <Field className="sm:col-span-2">
          <FieldLabel htmlFor={ids.quantity}>{quantityLabel}</FieldLabel>
          <Input
            id={ids.quantity}
            inputMode="decimal"
            autoComplete="off"
            value={draft.quantity}
            onChange={(e) => set({ quantity: e.target.value })}
          />
          {!fixedUnit && pricedByTheCount(draft.unitCode) && (
            <FieldDescription>In pieces.</FieldDescription>
          )}
        </Field>
        {!line &&
          kind === "board" &&
          board &&
          board.deckle16ths !== null &&
          board.chop16ths !== null &&
          board.deckle16ths > 0 &&
          board.chop16ths > 0 && (
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={ids.msf}>MSF</FieldLabel>
              <MsfInput
                id={ids.msf}
                sheets={
                  NUMBER.test(draft.quantity) && Number(draft.quantity) > 0
                    ? Number(draft.quantity)
                    : undefined
                }
                sheetFt2={sheetFt2Of(board.deckle16ths, board.chop16ths)}
                orderMultiple={null}
                onSheets={(sheets) => set({ quantity: sheets === undefined ? "" : String(sheets) })}
                label="MSF"
              />
              <FieldDescription>Rounds up to whole sheets.</FieldDescription>
            </Field>
          )}
        {!fixedUnit && (
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={ids.unit}>Unit</FieldLabel>
            <Select value={draft.unitCode} onValueChange={(v) => set({ unitCode: v })}>
              <SelectTrigger id={ids.unit} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {unitOptions.map((u) => (
                  <SelectItem key={u.code} value={u.code}>
                    {unitChoice(u)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {showCosts && (
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={ids.price}>
              {priceLabel} ({order.currencyCode})
            </FieldLabel>
            <PriceInput
              twin={cadTwin(currency)}
              id={ids.price}
              inputMode="decimal"
              autoComplete="off"
              placeholder={orderPrice === null ? undefined : String(orderPrice)}
              value={draft.price}
              onChange={(e) => set({ price: e.target.value })}
            />
          </Field>
        )}
        {coded && (
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={ids.discount}>Discount %</FieldLabel>
            <Input
              id={ids.discount}
              inputMode="decimal"
              autoComplete="off"
              value={draft.discountPct}
              onChange={(e) => set({ discountPct: e.target.value })}
            />
          </Field>
        )}
        <Field className="sm:col-span-2">
          <FieldLabel htmlFor={ids.due}>Due</FieldLabel>
          <Input
            id={ids.due}
            type="date"
            value={draft.dueOn}
            onChange={(e) => set({ dueOn: e.target.value })}
          />
          <FieldWarning text={afterRunText(draft.dueOn, runsOn)} />
        </Field>
        {forJob && (
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={ids.job}>Job</FieldLabel>
            <Input
              reads="text"
              id={ids.job}
              inputMode="numeric"
              autoComplete="off"
              placeholder={sundry ? "None" : "Stock sheets"}
              value={draft.job}
              onChange={(e) => set({ job: e.target.value })}
            />
            <FieldDescription>
              {sundry
                ? "The job it is bought for: what is received adds to that job's cost."
                : "The job the sheets are for. Its item's code prints after the PO number."}
            </FieldDescription>
          </Field>
        )}
        {product && (
          <>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={ids.pack}>Pack size</FieldLabel>
              <Input
                id={ids.pack}
                inputMode="decimal"
                autoComplete="off"
                value={draft.packSize}
                onChange={(e) => set({ packSize: e.target.value })}
              />
            </Field>
            <Field className="sm:col-span-4">
              <FieldLabel htmlFor={ids.ref}>Supplier ref</FieldLabel>
              <Input
                id={ids.ref}
                autoComplete="off"
                value={draft.supplierRef}
                onChange={(e) => set({ supplierRef: e.target.value })}
              />
            </Field>
          </>
        )}
        {coded && (
          <>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={ids.dept}>Department</FieldLabel>
              <Input
                id={ids.dept}
                autoComplete="off"
                value={draft.expenseDepartment}
                onChange={(e) => set({ expenseDepartment: e.target.value })}
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={ids.cc}>Cost centre</FieldLabel>
              <Input
                id={ids.cc}
                autoComplete="off"
                value={draft.expenseCostCentre}
                onChange={(e) => set({ expenseCostCentre: e.target.value })}
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={ids.nominal}>Nominal</FieldLabel>
              <Input
                id={ids.nominal}
                autoComplete="off"
                value={draft.expenseNominal}
                onChange={(e) => set({ expenseNominal: e.target.value })}
              />
              {!line && <FieldDescription>Blank: the supplier's default.</FieldDescription>}
            </Field>
          </>
        )}
      </div>
      {!line && kind === "board" && board?.isStockBoard && (
        <StockSheetLineReview
          partId={board.id}
          supplierCode={order.supplierCode}
          poNo={order.poNo}
          sheets={
            NUMBER.test(draft.quantity) && Number.isInteger(Number(draft.quantity))
              ? Number(draft.quantity)
              : 0
          }
          onSheets={(sheets) => set({ quantity: String(sheets) })}
          onOrderPrice={onOrderPrice}
        />
      )}
      {edit.notice}
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={submit}>
          {busy && <Loader2Icon className="animate-spin" />}
          {line ? "Save" : "Add line"}
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * What a tooling line buys: a new die or plates (its number when known, die type or colours),
 * or a replacement or spare for one in the register; and the items it is for.
 */
function ToolingFields({
  ids,
  draft,
  set,
  fixed,
  line,
}: {
  readonly ids: Record<
    | "tool"
    | "toolRecord"
    | "toolNumber"
    | "dieType"
    | "colours"
    | "items"
    | "numberUp"
    | "width"
    | "length"
    | "sheetWidth"
    | "sheetLength"
    | "board",
    string
  >;
  readonly draft: Draft;
  readonly set: (patch: Partial<Draft>) => void;
  readonly fixed: boolean;
  readonly line: PurchaseOrderLine | undefined;
}) {
  const kind = draft.toolChoice.endsWith("die") ? "die" : "plate";
  const replacing = namesTool(draft.toolChoice);
  const tools = AsyncResult.getOrElse(
    useAtomValue(toolingListAtom({ kind })),
    () => [] as ReadonlyArray<Tooling>,
  );
  const dieTypes = useDieTypeOptions(line?.tooling?.dieType);
  if (fixed && line?.tooling) {
    const t = line.tooling;
    return (
      <div className="bg-muted/50 grid gap-1 rounded-lg px-3 py-2.5 text-sm">
        <span>
          {t.kind === "die" ? "Die" : "Plates"} <span className="font-mono">{t.number}</span>
          {t.colours.length > 0 && ` · ${t.colours.join(", ")}`}
        </span>
        <span className="text-muted-foreground">
          Came in already: change it on the {t.kind === "die" ? "Dies" : "Printing plates"} screen.
          {t.specNos.length > 0 && ` For ${t.specNos.join(", ")}.`}
        </span>
      </div>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      <Field className="sm:col-span-3">
        <FieldLabel htmlFor={ids.tool}>What it buys</FieldLabel>
        <Select
          value={draft.toolChoice}
          onValueChange={(v) => set({ toolChoice: v as ToolChoice, toolingId: "" })}
        >
          <SelectTrigger id={ids.tool} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(toolChoiceLabels) as Array<ToolChoice>).map((c) => (
              <SelectItem key={c} value={c}>
                {toolChoiceLabels[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {replacing ? (
        <Field className="sm:col-span-3">
          <FieldLabel htmlFor={ids.toolRecord}>{kind === "die" ? "Die" : "Plates"}</FieldLabel>
          <Select value={draft.toolingId} onValueChange={(v) => set({ toolingId: v })}>
            <SelectTrigger id={ids.toolRecord} className="w-full">
              <SelectValue placeholder="Choose from the register" />
            </SelectTrigger>
            <SelectContent>
              {tools.map((t) => (
                <SelectItem key={t.id} value={String(t.id)}>
                  {t.number}
                  {t.description ? ` · ${t.description}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <Field className="sm:col-span-3">
          <FieldLabel htmlFor={ids.toolNumber}>Number</FieldLabel>
          <Input
            id={ids.toolNumber}
            autoComplete="off"
            maxLength={30}
            value={draft.toolNumber}
            onChange={(e) => set({ toolNumber: e.target.value })}
          />
          <FieldDescription>As it will be marked. Needed before it is received.</FieldDescription>
        </Field>
      )}
      {kind === "die" ? (
        <Field className="sm:col-span-3">
          <FieldLabel htmlFor={ids.dieType}>Die type</FieldLabel>
          <Select
            value={draft.dieType === "" ? "none" : draft.dieType}
            onValueChange={(v) => set({ dieType: v === "none" ? "" : v })}
          >
            <SelectTrigger id={ids.dieType} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not set</SelectItem>
              {dieTypes.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <Field className="sm:col-span-3">
          <FieldLabel htmlFor={ids.colours}>Colours</FieldLabel>
          <Input
            id={ids.colours}
            autoComplete="off"
            placeholder="e.g. Black, PMS 186"
            value={draft.colours}
            onChange={(e) => set({ colours: e.target.value })}
          />
          <FieldDescription>Up to six, separated by commas.</FieldDescription>
        </Field>
      )}
      <Field className="sm:col-span-3">
        <FieldLabel htmlFor={ids.items}>For items</FieldLabel>
        <Input
          id={ids.items}
          autoComplete="off"
          placeholder="e.g. ZZ0001"
          value={draft.specNos}
          onChange={(e) => set({ specNos: e.target.value })}
        />
        <FieldDescription>Item numbers. Receiving names the tool on each.</FieldDescription>
      </Field>
      {!draft.toolChoice.startsWith("repair") && (
        <MakerFields ids={ids} draft={draft} set={set} kind={kind} />
      )}
    </div>
  );
}

/**
 * What the maker needs to know, printed on the PO (Trello card 114): a die's number up, die
 * size, press sheet and board; plates' print size. A line raised for an item starts with what
 * the item has.
 */
function MakerFields({
  ids,
  draft,
  set,
  kind,
}: {
  readonly ids: Record<
    "numberUp" | "width" | "length" | "sheetWidth" | "sheetLength" | "board",
    string
  >;
  readonly draft: Draft;
  readonly set: (patch: Partial<Draft>) => void;
  readonly kind: "die" | "plate";
}) {
  const inches = (
    id: string,
    label: string,
    key: "width" | "length" | "sheetWidth" | "sheetLength",
  ) => (
    <Field className="sm:col-span-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        reads="size"
        id={id}
        autoComplete="off"
        inputMode="decimal"
        placeholder="in"
        value={draft[key]}
        onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)}
      />
    </Field>
  );
  return kind === "die" ? (
    <>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor={ids.numberUp}>Number up</FieldLabel>
        <Input
          id={ids.numberUp}
          autoComplete="off"
          inputMode="numeric"
          value={draft.numberUp}
          onChange={(e) => set({ numberUp: e.target.value })}
        />
      </Field>
      {inches(ids.width, "Die size width", "width")}
      {inches(ids.length, "Die size length", "length")}
      {inches(ids.sheetWidth, "Press sheet width", "sheetWidth")}
      {inches(ids.sheetLength, "Press sheet length", "sheetLength")}
      <Field className="sm:col-span-6">
        <FieldLabel htmlFor={ids.board}>Board grade and flute</FieldLabel>
        <Input
          id={ids.board}
          autoComplete="off"
          maxLength={60}
          placeholder="e.g. 32ECT C"
          value={draft.board}
          onChange={(e) => set({ board: e.target.value })}
        />
        <FieldDescription>Printed on the PO for the die maker.</FieldDescription>
      </Field>
    </>
  ) : (
    <>
      {inches(ids.width, "Print size width", "width")}
      {inches(ids.length, "Print size length", "length")}
    </>
  );
}

/** Enter in a search takes the only match, and goes on to the next box as it does in any form. */
const takeOnly = <Part,>(
  event: KeyboardEvent,
  search: string,
  matches: ReadonlyArray<Part>,
  onPick: (part: Part) => void,
) => {
  const [only, another] = matches;
  if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing)
    return;
  if (search.trim() !== "" && only !== undefined && another === undefined) onPick(only);
};

/** Board parts by size, grade or part number, stock sheets first. */
function BoardPicker({
  selected,
  onPick,
}: {
  readonly selected: StockPart | null;
  readonly onPick: (part: StockPart) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const result = useAtomValue(partsOfKindAtom("board"));
  // What open jobs need of each sheet, so the buyer orders for them and not only for the shelf.
  const figures = AsyncResult.getOrElse(
    useAtomValue(queryIf(useAccess().canCall("materialStockList"), () => boardFiguresAtom)),
    () => null,
  );
  const figuresOf = new Map(figures?.map((f) => [f.partId, f]) ?? []);
  // A size typed as a fraction, or with any x, finds the size shown.
  const found = sizedFinder(search);
  const size = sizeSearch(search);
  // "48 x 96", with or without the grade.
  const ofSize = (p: StockPart) => {
    const sheet = boardSheetOf(p);
    return (
      size !== null &&
      sheet !== null &&
      isSizeSearched(size, sheet) &&
      sheet.grade.toLowerCase().includes(size.rest.toLowerCase())
    );
  };
  const matches = AsyncResult.getOrElse(result, () => [] as ReadonlyArray<StockPart>)
    .filter(
      (p) =>
        p.active &&
        (ofSize(p) ||
          found(p.partNo) ||
          found(describePart(p)) ||
          found(p.grade ?? "") ||
          found(p.description)),
    )
    .toSorted(
      (a, b) => Number(b.isStockBoard) - Number(a.isStockBoard) || a.partNo.localeCompare(b.partNo),
    )
    .slice(0, 30);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Board</FieldLabel>
      <Input
        id={id}
        autoComplete="off"
        autoFocus
        placeholder="Search size, part number or grade"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => takeOnly(e, search, AsyncResult.isWaiting(result) ? [] : matches, onPick)}
      />
      <div className="max-h-48 overflow-y-auto rounded-md border">
        {AsyncResult.builder(result)
          .onInitial(() => <p className="text-muted-foreground px-3 py-2 text-sm">Loading…</p>)
          .onFailure(() => (
            <p className="text-destructive px-3 py-2 text-sm">Couldn't load the board.</p>
          ))
          .onSuccess(() =>
            matches.length === 0 ? (
              <p className="text-muted-foreground px-3 py-2 text-sm">
                No board matches. Add the sheet on the Inventory screen first.
              </p>
            ) : (
              <ul>
                {matches.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onPick(p)}
                      aria-pressed={selected?.id === p.id}
                      className={cn(
                        "hover:bg-muted flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm",
                        selected?.id === p.id && "bg-muted",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium tabular">
                        {describePart(p)}
                      </span>
                      <BoardFigures figures={figuresOf.get(p.id)} />
                      {p.isStockBoard && (
                        <span className="text-muted-foreground text-xs">stock sheet</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ),
          )
          .render()}
      </div>
    </Field>
  );
}

const boardFiguresAtom = RlOneClient.query(
  "materialStockList",
  { kind: "board" },
  { reactivityKeys: [purchasingKey, stockKey] },
);

/** "72 in stock · 2,151 needed · 2,079 short" for a sheet, beside it in the picker. */
function BoardFigures({ figures }: { readonly figures: MaterialStockLine | undefined }) {
  if (!figures) return null;
  const short = Math.ceil(-figures.available);
  return (
    <span className="text-muted-foreground shrink-0 text-xs tabular">
      {[
        `${formatNumber(figures.physical - figures.setAside)} in stock`,
        ...(figures.onOrder > 0 ? [`${formatNumber(figures.onOrder)} on order`] : []),
        ...(figures.required > 0 ? [`${formatNumber(figures.required)} needed`] : []),
      ].join(" · ")}
      {short > 0 && (
        <span className="text-critical-ink font-medium"> · {formatNumber(short)} short</span>
      )}
    </span>
  );
}

/** Search what is bought into stock (bought-in products, tape, wrap) by part number, description or supplier ref. */
export function PartPicker({
  supplierCode,
  selected,
  onPick,
}: {
  readonly supplierCode: string;
  readonly selected: PurchasablePart | null;
  readonly onPick: (part: PurchasablePart) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const result = useAtomValue(purchasablePartsAtom(supplierCode, query));
  const found = AsyncResult.getOrElse(result, () => [] as ReadonlyArray<PurchasablePart>);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Product</FieldLabel>
      <Input
        id={id}
        autoComplete="off"
        autoFocus
        placeholder="Search part number or description"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        // Not from the answer to fewer letters.
        onKeyDown={(e) => takeOnly(e, search, query === search ? found : [], onPick)}
      />
      <div className="max-h-48 overflow-y-auto rounded-md border">
        {AsyncResult.builder(result)
          .onInitial(() => <p className="text-muted-foreground px-3 py-2 text-sm">Searching…</p>)
          .onFailure(() => (
            <p className="text-destructive px-3 py-2 text-sm">Couldn't search the products.</p>
          ))
          .onSuccess((parts) =>
            parts.length === 0 ? (
              <p className="text-muted-foreground px-3 py-2 text-sm">
                Nothing stocked matches. A box must be an item bought in to receive to stock; tape,
                wrap and the like must be a part of the kind Other.
              </p>
            ) : (
              <ul>
                {parts.map((p) => (
                  <li key={p.partId}>
                    <button
                      type="button"
                      onClick={() => onPick(p)}
                      aria-pressed={selected?.partId === p.partId}
                      className={cn(
                        "hover:bg-muted flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm",
                        selected?.partId === p.partId && "bg-muted",
                      )}
                    >
                      <span className="font-mono">{p.partNo}</span>
                      <span className="text-muted-foreground min-w-0 flex-1 truncate">
                        {p.description}
                      </span>
                      {p.hasSupplierPrice && (
                        <span className="text-muted-foreground text-xs">price on file</span>
                      )}
                      {(p.versionNo ?? 0) < (p.latestVersionNo ?? 0) && (
                        <span className="text-warning-ink text-xs">older version</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ),
          )
          .render()}
      </div>
    </Field>
  );
}
