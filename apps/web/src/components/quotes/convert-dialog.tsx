import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type ConversionBoard,
  type ConvertQuoteInput,
  type ConvertQuoteResult,
  type Customer,
  type CustomerCode,
  type DeliveryAddress,
  type IsoDate,
  type Quote,
  type SalesOrderSummary,
  sameQuantity,
} from "@rl-one/domain";
import {
  type BaseInputs,
  CHIPBOARD_DOUBT,
  coloursText,
  inchesText,
  isDieNotSaid,
  isNamelessStep,
  oneTimeForQty,
  otherWayBreak,
  quotedPriceFor,
  readWonNote,
  roundUnitPrice,
  saysChipboardButCorrugated,
  storedOtherPrice,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { CreditStatusBadge, creditStatusHint } from "@/components/customers/customer-meta";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { useOpenCreditOverride } from "@/components/finance/use-credit-override";
import {
  ClosedDayHint,
  DuplicatePoWarning,
  RequiredPoWarning,
} from "@/components/orders/po-warnings";
import { PriceInput } from "@/components/price-input";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { fillsBox } from "@/lib/fills-box";
import { formatCadIn, formatDate, formatInteger, formatMoney, todayIso } from "@/lib/format";
import { useSendForBoardDecision } from "@/lib/order-entry-settings";
import { itemPalletPriceText } from "@/lib/pallet-charge";
import { foreignTwin } from "@/lib/price-twin";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { stylesAtom } from "@/rpc/estimating";
import { orderBookFirstPage } from "@/rpc/orders";
import { conversionPreviewQuery, convertQuoteAtom, convertQuoteKeys } from "@/rpc/quote-workflow";
import { palletTypesAtom } from "@/rpc/specs";
import {
  innerBoardDifference,
  itemBoardDifference,
  matchOf,
  needsBoard,
  pieceBoardDifference,
  pricedFor,
  pricedOnText,
} from "./convert-board";
import {
  type ComponentRow,
  componentsOf,
  KitComponentsField,
  kitRowsOf,
  PiecesNotMade,
  useQuotedParts,
} from "./convert-kit-components";
import {
  BoardDifference,
  BoardPicker,
  boardKey,
  boardText,
  choiceOf,
  MissingBoard,
  RollGradeNote,
  StylePicker,
} from "./convert-pickers";
import { convertedItem } from "./converted-spec";
import { ExpiredNotice } from "./expired-notice";
import { unfinishedSave } from "./lost-answer";
import { QuotePriceCautions } from "./price-cautions";
import { savedWarnings, shipToAddress, storedOneTime } from "./quote-copy";
import { ApplyRebuildForm } from "./rebuild-apply";
import { increasePctText } from "./requote-dialog";
import { StepMachines, stepsWithoutMachine } from "./step-machines";

/** Turn a quote into a spec (and optionally an order). OWNER: quote workflow web agent. */
export interface ConvertQuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConverted: (result: Pick<ConvertQuoteResult, "quote">) => void;
  /** An expired draft was dated today; the dialog stays open. */
  readonly onChanged: (quote: Quote) => void;
  /** An expired sent quote was requoted instead. */
  readonly onRequoted: (quote: Quote) => void;
}

/** A quote with no customer has no account to read. */
const noAccountAtom: Atom.Atom<AsyncResult.AsyncResult<Customer | null, unknown>> = Atom.make(
  AsyncResult.success(null),
);
const noAddressesAtom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>> =
  Atom.make(AsyncResult.success([]));

/** How the product is supplied: made here, or bought in (1.8). */
type Supply = "make" | "receive_to_stock" | "supplier_despatch";
const supplyLabels: Record<Supply, string> = {
  make: "Make it here",
  receive_to_stock: "Buy it in, receive into stock",
  supplier_despatch: "Buy it in, the supplier ships it",
};

/** The print colours the item gets, and whether any is still to be named there. */
const printNote = (colours: number, names: ReadonlyArray<string>) => {
  const named = names.filter((n) => n !== "").length;
  const printed = `Printed ${coloursText(
    colours,
    names.map((name) => ({ name, kind: "stock" as const })),
  )}`;
  if (named >= colours) return `${printed}.`;
  return `${printed}; name ${named > 0 ? "the rest" : "the colours"} on the item.`;
};

const addressText = (a: DeliveryAddress) =>
  [a.name, a.addressLines.find((l) => l.trim() !== "")].filter(Boolean).join(", ");

/** With no delivery address the delivery note names the customer's own. */
const OWN_ADDRESS = "Ships to the customer's own address";

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

/** A money total, or a dash when hidden. */
const total = (v: number | null) => (v === null ? "—" : formatMoney(v));

export function ConvertQuoteDialog({
  quote,
  open,
  onOpenChange,
  onConverted,
  onChanged,
  onRequoted,
}: ConvertQuoteDialogProps) {
  const canOrder = useAccess().can("orders.edit");
  if (quote.rebuild !== null) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader className="max-sm:px-6">
            <DialogTitle>
              Apply quote {quote.reference} to item {quote.rebuild.specNo}
            </DialogTitle>
            <DialogDescription>
              The item gets a new version from the quote and keeps its number, orders, history and
              files.
            </DialogDescription>
          </DialogHeader>
          {open && (
            <ApplyRebuildForm
              quote={quote}
              rebuild={quote.rebuild}
              onClose={() => onOpenChange(false)}
              onApplied={onConverted}
            />
          )}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="max-sm:px-6">
          <DialogTitle>
            Convert quote {quote.reference} to an {canOrder ? "order" : "item"}
          </DialogTitle>
          <DialogDescription>
            {canOrder
              ? "Say what they ordered. The quote fills in the rest, and its item is made with the order."
              : "The quote fills in the item: its board, style, sizes, packing, route and prices."}
          </DialogDescription>
        </DialogHeader>
        {open && <ExpiredNotice quote={quote} onRedated={onChanged} onRequoted={onRequoted} />}
        {open && <QuotePriceCautions quote={quote} />}
        {open && (
          <ConvertForm
            quote={quote}
            onClose={() => onOpenChange(false)}
            onConverted={onConverted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConvertForm({
  quote,
  onClose,
  onConverted,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onConverted: (result: ConvertQuoteResult) => void;
}) {
  const convert = useAtomSet(convertQuoteAtom, { mode: "promiseExit" });
  // Raising the order too is order entry (`orders.edit`).
  const access = useAccess();
  const canOrder = access.can("orders.edit");
  const canConvert = access.canCall("convertProspect");
  // The lead time the quote gave the customer, else the sales lead time in Setup.
  const leadDays = quote.ordering.leadTimeDays;
  const proposedDue = useProposedDueDate(todayIso(), undefined, leadDays ?? undefined);
  // A price the approver refused can't go on the item.
  const twoPrices = storedOtherPrice(quote.results);
  // Which of its two prices the customer took: the one their copy gave, until another is picked.
  const [otherPicked, setOther] = useState<boolean | undefined>(undefined);
  const otherPrice = twoPrices !== null && (otherPicked ?? quote.copy.prices === "other");
  const breaks = (
    twoPrices !== null && otherPrice
      ? quote.breaks.flatMap((b) => otherWayBreak(twoPrices, b) ?? [])
      : quote.breaks
  ).filter(
    (b) =>
      b.quantity > 0 &&
      !quote.priceApprovals.some((a) => !a.approved && sameQuantity(a.quantity, b.quantity)),
  );
  const previewResult = useAtomValue(conversionPreviewQuery(quote.quoteNo, otherPrice));
  const preview = AsyncResult.isSuccess(previewResult) ? previewResult.value : null;
  const stylesResult = useAtomValue(stylesAtom({}));
  const styles = AsyncResult.isSuccess(stylesResult) ? stylesResult.value : [];

  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(breaks.slice(0, MAX_SPEC_BREAKS).map((b) => b.seq)),
  );
  // What the customer said yes to, noted when the quote was marked won.
  const said = readWonNote(quote.events.findLast((e) => e.action === "won")?.note ?? "");
  const saidBreak =
    said.quantity === null
      ? undefined
      : (({ exact, below }) => exact ?? below)(quotedPriceFor(breaks, said.quantity));
  // Whoever may enter orders raises it with the spec unless they untick it (1.3).
  const [withOrderPicked, setWithOrder] = useState(canOrder);
  const [pickedSeq, setPickedSeq] = useState<number | null>((saidBreak ?? breaks[0])?.seq ?? null);
  const [orderQty, setOrderQty] = useState(String(said.quantity ?? breaks[0]?.quantity ?? ""));
  // The quantity between two breaks that takes the price of the break below it, when chosen.
  const [belowFor, setBelowFor] = useState<number | null>(null);
  // The date they asked for while it can still be met, else the lead time, until one is typed.
  const [datePicked, setDate] = useState<string | undefined>(undefined);
  const requiredDate =
    datePicked ??
    (said.wantedBy !== null && said.wantedBy >= todayIso() ? said.wantedBy : proposedDue) ??
    "";
  // The customer's price increases since the quote date: only when asked for.
  const increase = quote.priceIncreaseSince;
  const [increasePicked, setWithIncrease] = useState(false);
  const withIncrease = increasePicked && increase !== null;
  const priced = (price: number | null) =>
    price === null || !withIncrease ? price : roundUnitPrice(price * increase.factor);
  // Follows the picked order's PO until one is typed.
  const [poPicked, setPoRef] = useState<string | undefined>(undefined);
  // An open order of the customer's the item goes on; null raises a new one.
  const [addToPicked, setAddTo] = useState<SalesOrderSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [supplyPicked, setSupply] = useState<Supply | undefined>(undefined);
  // Each of these follows the preview's suggestion until the user changes it.
  const [boardPicked, setBoard] = useState<string | null | undefined>(undefined);
  const [stylePicked, setStyle] = useState<number | null | undefined>(undefined);
  const [palletPicked, setPallet] = useState<string | undefined>(undefined);
  // Amounts for charges quoted "to be confirmed", by key; blank leaves one uncharged.
  const [confirmed, setConfirmed] = useState<Readonly<Record<string, string>>>({});
  const [diePicked, setDie] = useState<string | undefined>(undefined);
  const [palletTypePicked, setPalletType] = useState<string | null | undefined>(undefined);
  const [newDiePicked, setNewDie] = useState<boolean | undefined>(undefined);
  const [newPlatesPicked, setNewPlates] = useState<boolean | undefined>(undefined);
  const [boardDecisionPicked, setBoardDecision] = useState<boolean | undefined>(undefined);
  const boardDecisionDefault = useSendForBoardDecision();
  const palletTypes = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []);
  const [addressPicked, setAddress] = useState<number | null | undefined>(undefined);
  // A kitted quote's components (1.4); a piece's or the inner sleeve's board (1.5).
  const [componentRows, setComponentRows] = useState<ReadonlyArray<ComponentRow>>(() =>
    kitRowsOf(quote),
  );
  const quotedParts = useQuotedParts(componentRows, setComponentRows);
  const [piecePicked, setPiece] = useState<Readonly<Record<string, string | null>>>({});
  // Converts at typed prices with no cost behind them; charges the freight beside the price.
  const [acceptNoCost, setAcceptNoCost] = useState(false);
  const [freightPicked, setFreight] = useState<boolean | undefined>(undefined);
  const [innerPicked, setInner] = useState<string | null | undefined>(undefined);
  const [machinePicked, setMachine] = useState<Readonly<Record<string, string | null>>>({});
  // What the server said the last time, until something on the form changes.
  const [refusal, setRefusal] = useState<string | null>(null);

  const account = useAtomValue(
    quote.customerCode !== null
      ? (customerAtom(quote.customerCode as CustomerCode) as Atom.Atom<
          AsyncResult.AsyncResult<Customer | null, unknown>
        >)
      : noAccountAtom,
  );
  const customer = AsyncResult.isSuccess(account) ? account.value : null;
  const addressesResult = useAtomValue(
    quote.customerCode !== null
      ? (deliveryAddressesAtom(quote.customerCode as CustomerCode) as Atom.Atom<
          AsyncResult.AsyncResult<ReadonlyArray<DeliveryAddress>, unknown>
        >)
      : noAddressesAtom,
  );
  const addresses = AsyncResult.isSuccess(addressesResult)
    ? addressesResult.value.filter((a) => a.active)
    : [];
  // The quote's Ship to, else the customer's default, else their only one, as the server picks
  // when none is chosen.
  const shipTo = shipToAddress(addresses, quote.copy.shipToAddressId);
  const addressId = addressPicked !== undefined ? addressPicked : (shipTo?.id ?? null);

  // An account on stop still takes the one order a credit override lets through (PCKs017).
  const stopped = customer?.creditStatus === "on_stop";
  const override = useOpenCreditOverride(quote.customerCode ?? undefined, "order", stopped);
  const onStop = stopped && override === null;
  const withOrder = canOrder && withOrderPicked && !onStop;
  const addTo = withOrder ? addToPicked : null;
  const poRef = poPicked ?? (said.customerPo || (addTo?.customerPo ?? ""));
  /** What the order is billed in: an existing one keeps the currency it was entered in. */
  const orderCurrency = addTo?.currencyCode ?? customer?.currencyCode ?? "CAD";
  /** Billed in another currency: the order takes the quote's C$ prices converted. */
  const usd = orderCurrency !== "CAD";
  /** The prices in both, at the rate the order takes: its own, or the quote's for a new one. */
  const currency = useCadRates().selling(
    addTo ??
      (customer && {
        currencyCode: customer.currencyCode,
        exchangeRate: customer.currencyCode === "USD" ? quote.usdSell : null,
      }),
  );
  const shownPrice = (v: number | null) => formatCadIn(v, currency, unitPriceText);
  const [converted, setConverted] = useState(false);
  // A prospect becomes a customer at its first PO (go-live questionnaire S3): before the order.
  const prospect =
    withOrder && !converted && customer?.accountType === "prospect" ? customer : null;
  const ids = {
    qty: useId(),
    date: useId(),
    po: useId(),
    brk: useId(),
    order: useId(),
    addTo: useId(),
    supply: useId(),
    board: useId(),
    style: useId(),
    pallet: useId(),
    palletType: useId(),
    newDie: useId(),
    newPlates: useId(),
    boardDecision: useId(),
    increase: useId(),
    die: useId(),
    address: useId(),
    inner: useId(),
    charge: useId(),
    problem: useId(),
    way: useId(),
    noCost: useId(),
    freight: useId(),
  };

  // A custom quote of plain costs: nothing on it says whether it is made or bought.
  const askSupply =
    quote.quoteType === "custom" &&
    preview !== null &&
    preview.steps.length === 0 &&
    preview.boardLabel === null &&
    !preview.boardRequired &&
    preview.pieces.length === 0 &&
    !preview.kit &&
    preview.rollGrade === null;
  const supply = supplyPicked ?? "make";
  const making = supply === "make";
  /** The item an earlier version of this quote became: this one adds a version to it. */
  const earlierItem =
    quote.versions
      .flatMap((v) =>
        v.quoteNo !== quote.quoteNo && v.specNo !== null
          ? [{ specNo: String(v.specNo), reference: v.reference }]
          : [],
      )
      .at(-1) ?? null;
  const seesCosts = access.can("costs.view");
  const pieces = making ? (preview?.pieces ?? []) : [];
  const kitted = making && preview?.kit === true;
  const parsedComponents = kitted ? componentsOf(componentRows) : { components: [] };
  const components = "components" in parsedComponents ? parsedComponents.components : [];
  const componentError = "error" in parsedComponents ? parsedComponents.error : null;
  const findBoard = (key: string | null) =>
    preview?.boards.find((b) => boardKey(b) === key) ?? null;
  // A quoted quantity typed is that break, as it is when its button is pressed.
  const typedBreak = quotedPriceFor(breaks, parseWholeQuantity(orderQty) ?? 0).exact;
  const pickedBreak = breaks.find((b) => b.seq === pickedSeq);
  const orderSeq =
    typedBreak && typedBreak.quantity !== pickedBreak?.quantity ? typedBreak.seq : pickedSeq;
  // The quantity ordered, else the item's first, says which supplier's price the quote used.
  const mainSeq =
    withOrder && breaks.some((b) => b.seq === orderSeq)
      ? (orderSeq ?? undefined)
      : breaks.find((b) => chosen.has(b.seq))?.seq;
  const keyOf = (b: { readonly kind: string; readonly id: number } | null | undefined) =>
    b ? boardKey(b) : null;
  const pieceBoards = pieces.map((p) => {
    const priced = pricedFor(p.pricedBy, mainSeq);
    const suggested = keyOf(priced?.suggestedBoard ?? p.suggestedBoard);
    const key = p.key in piecePicked ? (piecePicked[p.key] ?? null) : suggested;
    const differs = (b: ConversionBoard | null) => pieceBoardDifference(p, b, mainSeq);
    const board = findBoard(key);
    return {
      piece: p,
      key,
      board,
      priced,
      difference: differs(board),
      suggestedDiffers: differs(findBoard(suggested)) !== null,
    };
  });
  const pieceMissing = pieceBoards.some((x) => x.piece.boardRequired && x.board === null);
  const innerPriced = pricedFor(preview?.innerBoard?.pricedBy ?? [], mainSeq);
  const innerSuggested = keyOf(innerPriced?.suggestedBoard ?? preview?.innerBoard?.suggestedBoard);
  const innerChoice = innerPicked !== undefined ? innerPicked : innerSuggested;
  const innerBoard = findBoard(innerChoice);
  const innerDiffers = (b: ConversionBoard | null) =>
    preview?.innerBoard == null ? null : innerBoardDifference(preview.innerBoard, b, mainSeq);
  const innerDifference = innerDiffers(innerBoard);
  const innerMissing = making && preview?.innerBoard != null && innerBoard === null;
  const boardPriced = pricedFor(preview?.pricedBy ?? [], mainSeq);
  const boardSuggested = keyOf(boardPriced?.suggestedBoard ?? preview?.suggestedBoard);
  const boardChoice = boardPicked !== undefined ? boardPicked : boardSuggested;
  const board = findBoard(boardChoice);
  // A job cut from a roll takes the roll grade the quote's roll stock matches.
  const roll = preview?.rollGrade ?? null;
  const boardRequired = preview !== null && needsBoard(preview);
  const boardMissing = making && pieces.length === 0 && boardRequired && board === null;
  const boardDiffers = (b: ConversionBoard | null) =>
    preview === null ? null : itemBoardDifference(preview, b, mainSeq);
  // Nobody is bought from who was not the one priced without it being said.
  const difference = boardDiffers(board);
  // A kit is ordered with its components: the order waits until they are listed.
  const componentsMissing = kitted && components.length === 0;
  // The quote's own style unless another is picked: the server adds it when RL One does not have
  // it in the quote's flute, so it is only sent when somebody changed it.
  const quotedStyle = preview?.suggestedStyle ?? null;
  const styleId = stylePicked !== undefined ? stylePicked : (quotedStyle?.id ?? null);
  const pallet =
    palletPicked ?? (preview && preview.palletQty > 0 ? String(preview.palletQty) : "");
  /** Pieces per pallet; 0 when none is given, null when the text is no whole number. */
  const palletQty = /^0*$/.test(pallet.trim()) ? 0 : parseWholeQuantity(pallet);
  const palletOk = palletQty !== null;
  const dieRef = diePicked ?? preview?.dieRef ?? "";
  const palletType =
    palletTypePicked !== undefined ? palletTypePicked : (preview?.suggestedPalletType ?? null);
  // What goes on Tooling to order: the quote's ticks, and what it charges new tooling for, a die
  // that has its number already included.
  const newDie = newDiePicked ?? (quote.tooling.newDie || preview?.chargedTooling.die === true);
  const newPlates =
    newPlatesPicked ?? (quote.tooling.newPlates || preview?.chargedTooling.plates === true);
  // What the quote leaves open is asked for in the form, and stays there once it is answered.
  const open = {
    board:
      preview !== null &&
      ((preview.suggestedBoard === null && (boardRequired || (roll !== null && !roll.adds))) ||
        // Another supplier's than the one priced: the person picks, or leaves it.
        boardDiffers(findBoard(boardSuggested)) !== null),
    inner:
      preview?.innerBoard != null &&
      (preview.innerBoard.suggestedBoard === null ||
        innerDiffers(findBoard(innerSuggested)) !== null),
    pieces: pieceBoards.some(
      (x) => (x.piece.boardRequired && x.piece.suggestedBoard === null) || x.suggestedDiffers,
    ),
    palletType:
      preview !== null && preview.palletSize !== "" && preview.suggestedPalletType === null,
  };
  const [asked, setAsked] = useState(open);
  if (
    (open.board && !asked.board) ||
    (open.inner && !asked.inner) ||
    (open.pieces && !asked.pieces) ||
    (open.palletType && !asked.palletType)
  ) {
    setAsked({
      board: asked.board || open.board,
      inner: asked.inner || open.inner,
      pieces: asked.pieces || open.pieces,
      palletType: asked.palletType || open.palletType,
    });
  }
  /** Whether what comes from the quote is open to change. */
  const [changing, setChanging] = useState(false);
  const boardDecision = boardDecisionPicked ?? boardDecisionDefault;
  // Steps whose rate names no machine: whoever converts picks one, once for each rate.
  const unrouted = making ? stepsWithoutMachine(preview?.steps ?? []) : [];
  const nameless = unrouted.flatMap((s) => s.labels).filter(isNamelessStep).length;
  /** What on the quote looks wrong, though it converts. */
  const doubts = [
    ...(saysChipboardButCorrugated(quote.title, quote.quoteType, quote.inputs as BaseInputs)
      ? [CHIPBOARD_DOUBT]
      : []),
    // A die number typed here says which die it is.
    ...(making && dieRef.trim() === "" ? savedWarnings(quote.results).filter(isDieNotSaid) : []),
    ...(nameless === 0
      ? []
      : [
          nameless === 1
            ? 'A step on the quote has no name, so nobody can tell which machine it is for. Name it on the quote first, or the job sheet says only "Step 1".'
            : `${nameless} steps on the quote have no name, so nobody can tell which machines they are for. Name them on the quote first, or the job sheet says only "Step 1".`,
        ]),
  ];
  const pickedMachines = unrouted.flatMap(({ step }) => {
    const machineCode = machinePicked[step];
    return machineCode ? [{ step, machineCode }] : [];
  });

  const blocked = quote.needsApproval
    ? "This quote needs approval before it can be converted. Submit it for approval first."
    : quote.customerCode === null
      ? "Pick the customer on the quote first: an item belongs to a customer."
      : breaks.length === 0
        ? "This quote has no priced breaks. Add a quantity and save it first."
        : quote.status === "lost"
          ? "This quote is marked lost. Move it back to draft first."
          : null;

  const toggle = (seq: number, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(seq);
    else next.delete(seq);
    setChosen(next);
  };

  const orderBreak = breaks.find((b) => b.seq === orderSeq);
  const qty = parseWholeQuantity(orderQty) ?? 0;
  const qtyOk = qty > 0;
  // A quoted quantity takes its price; one between breaks only offers the break below.
  const quoted = qtyOk ? quotedPriceFor(breaks, qty) : null;
  const below = quoted?.below;
  const priceBreak = quoted?.exact ?? (belowFor === qty ? below : undefined);
  const orderPrice = priced(priceBreak?.unitPrice ?? null);
  /** Takes the price of the break below, for a quantity the quote did not price. */
  const offerBelow = withOrder && below && !priceBreak && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="justify-self-start"
      onClick={() => setBelowFor(qty)}
    >
      Use quoted break of {formatInteger(below.quantity)}
      {below.unitPrice === null ? "" : ` (${shownPrice(priced(below.unitPrice))} each)`}
    </Button>
  );

  // Breaks with no material price: ones nobody typed a price for wait for the quote to be put
  // right; ones with a typed price wait for a yes, unless nothing is made from that material.
  const unpriced = (preview?.unpriced ?? []).filter(
    (u) => chosen.has(u.seq) || u.seq === priceBreak?.seq,
  );
  const unpricedWhy = [...new Set(unpriced.map((u) => u.why))].join("; ");
  const cannotPrice = unpriced.some((u) => !u.typed);
  const askNoCost = making && unpriced.length > 0 && !cannotPrice;
  const missingSize = preview?.missingSize ?? null;
  /** What has to be put right on the quote itself before it converts at all. */
  const quoteProblem = [
    ...(missingSize === null ? [] : [missingSize]),
    ...(cannotPrice ? [`The material has no price (${unpricedWhy})`] : []),
  ];
  /** Several addresses and none the usual one: nobody guesses where an order ships. */
  const askAddress = withOrder && addTo === null && addresses.length > 1 && shipTo === null;
  /** Truck freight the quote works out beside its price, for the quantity ordered. */
  const freightEach =
    withOrder && qtyOk ? (preview?.freight.find((f) => f.seq === priceBreak?.seq)?.each ?? 0) : 0;
  // It is part of what was quoted, so leaving it off is somebody's choice.
  const chargeFreight = freightPicked ?? true;

  const amounts = Object.entries(confirmed).flatMap(([key, text]) => {
    const clean = text.replace(/[$,\s]/g, "");
    return clean === "" ? [] : [[key, Number(clean)] as const];
  });
  /** What the order is billed once: the die, the plates and the other one-time charges. */
  const once = oneTimeForQty(storedOneTime(quote.results) ?? [], priceBreak?.quantity).flatMap(
    (c) => {
      const amount = c.toConfirm ? (amounts.find(([key]) => key === c.key)?.[1] ?? 0) : c.amount;
      return amount > 0 ? [{ label: c.label.trim() || c.kind, amount }] : [];
    },
  );
  const onceTotal = once.reduce((sum, c) => sum + c.amount, 0);
  const smallest = Math.min(...breaks.map((b) => b.quantity));
  /** Why it can't be converted as the form stands; said beside the button. */
  const problem =
    chosen.size === 0
      ? "Tick at least one price break for the item."
      : quoteProblem.length > 0
        ? "Put the quote right first: what it is missing is at the top."
        : askNoCost && !acceptNoCost
          ? "The quote's material has no price: tick to convert at its prices, or put the quote right."
          : prospect !== null
            ? `${prospect.name} is a prospect: convert it to a customer first, or untick the order.`
            : boardMissing || pieceMissing
              ? "Pick the board the job is cut from."
              : askSupply && supplyPicked === undefined
                ? "Say whether it is made here or bought in: the quote has no board and no steps."
                : askAddress && addressPicked === undefined
                  ? "Pick where the order ships."
                  : innerMissing
                    ? "Pick the inner sleeve's board."
                    : componentError !== null
                      ? componentError
                      : withOrder && componentsMissing
                        ? "List the kit's components to raise its order, or untick the order."
                        : making && !palletOk
                          ? `Pallet quantity: ${quantityProblem(pallet).toLowerCase()}.`
                          : amounts.some(([, amount]) => !(Number.isFinite(amount) && amount >= 0))
                            ? "Type the charges to be confirmed as amounts, or leave them blank."
                            : !withOrder
                              ? null
                              : !qtyOk
                                ? "Type the order's quantity as a whole number."
                                : priceBreak
                                  ? null
                                  : below
                                    ? `The quote has no price for ${formatInteger(qty)}, so the order can't be raised. Use the price for ${formatInteger(below.quantity)}, or requote for this quantity.`
                                    : `The quote has no price for ${formatInteger(qty)}, so the order can't be raised. Order at least ${formatInteger(smallest)}, its smallest break, or requote for this quantity.`;

  const go = async () => {
    // The reason is beside the button; Enter in a field gets here with it showing.
    if (problem !== null) return;
    const allChosen = chosen.size === breaks.length;
    const payload: ConvertQuoteInput = {
      quoteNo: quote.quoteNo,
      ...(twoPrices === null ? {} : { otherPrice }),
      ...(allChosen
        ? {}
        : { breakSeqs: breaks.filter((b) => chosen.has(b.seq)).map((b) => b.seq) }),
      // Without the preview the server falls back to its own suggestions.
      ...(preview === null
        ? {}
        : {
            ...(making && pieces.length === 0 && board?.kind === "supplier"
              ? { supplierMaterialId: board.id }
              : {}),
            ...(making && pieces.length === 0 && board?.kind === "stock"
              ? { stockBoardPartId: board.id }
              : {}),
            ...(pieces.length > 0
              ? { pieceBoards: pieceBoards.map((x) => choiceOf(x.board)) }
              : {}),
            ...(making && innerBoard !== null ? { innerBoard: choiceOf(innerBoard)! } : {}),
            ...(kitted && components.length > 0 ? { components } : {}),
            ...(stylePicked === undefined ? {} : { styleId: stylePicked }),
            ...(making && pickedMachines.length > 0 ? { machines: pickedMachines } : {}),
            ...(palletQty === null ? {} : { palletQty }),
            dieRef: dieRef.trim(),
            ...(making ? { palletTypeCode: palletType, newTooling: { newDie, newPlates } } : {}),
          }),
      // Only one that was picked: the server knows the quote's Ship to even when we don't.
      ...(addressPicked === undefined ? {} : { deliveryAddressId: addressPicked }),
      ...(withIncrease ? { withIncrease: true } : {}),
      ...(askNoCost && acceptNoCost ? { acceptNoCost: true } : {}),
      ...(making ? {} : { boughtIn: supply }),
      ...(amounts.length > 0 ? { confirmedCharges: Object.fromEntries(amounts) } : {}),
      ...(withOrder && orderBreak
        ? {
            order: {
              breakSeq: orderBreak.seq,
              quantity: qty,
              ...(quoted?.exact || !priceBreak ? {} : { priceBreakSeq: priceBreak.seq }),
              ...(requiredDate === "" ? {} : { requiredDate: requiredDate as IsoDate }),
              ...(poRef.trim() === "" ? {} : { customerOrderRef: poRef.trim() }),
              ...(making && boardDecision ? { sendForBoardDecision: true } : {}),
              ...(freightEach > 0 ? { chargeFreight } : {}),
              ...(addTo === null ? {} : { addToOrderNo: addTo.orderNo }),
            },
          }
        : {}),
    };
    setRefusal(null);
    setPending(true);
    const exit = await convert({ payload, reactivityKeys: convertQuoteKeys(quote.quoteNo) });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const r = exit.value;
      toast.success(`Quote ${quote.reference} converted`, {
        description: (
          <span className="flex flex-wrap gap-x-3">
            <Link
              to="/specs/$specNo"
              params={{ specNo: String(r.specNo) }}
              className="underline underline-offset-4"
            >
              Item {convertedItem(quote, r.specNo)}
            </Link>
            {r.pieceSpecNos.length > 0 && (
              <span>
                a kit of {r.pieceSpecNos.length} piece items ({r.pieceSpecNos.join(", ")})
              </span>
            )}
            {r.salesOrderNo !== null ? (
              <Link
                to="/orders/$orderNo"
                params={{ orderNo: String(r.salesOrderNo) }}
                className="underline underline-offset-4"
              >
                {addTo === null ? "Order" : "Added to order"} {r.salesOrderNo}
              </Link>
            ) : (
              <span>
                {access.can("quotes.approve")
                  ? "is pending: open it and press Approve, then it can be ordered"
                  : `waits for ${whoCan("quotes.approve")} to approve it before it can be ordered`}
              </span>
            )}
          </span>
        ),
        duration: 10_000,
      });
      onConverted(r);
      onClose();
      return;
    }
    const { lost, message } = unfinishedSave(exit);
    setRefusal(lost ? message : `The quote was not converted. ${message}`);
  };

  if (blocked) {
    return (
      <>
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">{blocked}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }

  const palletTypeText = palletTypes.find((t) => t.code === palletType)?.description ?? palletType;
  const styleText = styles.find((st) => st.id === styleId)?.description ?? quotedStyle?.description;
  const tooling = [newDie ? "new die" : "", newPlates ? "new print plates" : ""].filter(Boolean);
  const address = addresses.find((a) => a.id === addressId);
  /** What the quote fills in, on one line, so nobody has to open it to see that it is right. */
  const fromQuote = [
    making
      ? pieces.length > 0
        ? `a kit of ${pieces.length === 1 ? "its piece" : `${pieces.length} pieces`}`
        : board !== null
          ? boardText(board)
          : (preview?.boardLabel ?? "")
      : supplyLabels[supply].toLowerCase(),
    styleText ?? "",
    making && palletQty !== null && palletQty > 0
      ? `${formatInteger(palletQty)} a pallet${palletTypeText ? ` (${palletTypeText})` : ""}`
      : "",
    making ? tooling.join(" and ") : "",
    chosen.size === 1 ? "1 price break" : `${chosen.size} price breaks`,
    addTo !== null
      ? `ships to order ${addTo.orderNo}'s address`
      : address
        ? `ships to ${addressText(address)}`
        : askAddress && addressPicked === undefined
          ? ""
          : OWN_ADDRESS.toLowerCase(),
  ]
    .filter((part) => part !== "")
    .join(" · ");
  const atMax = chosen.size >= MAX_SPEC_BREAKS;

  // Each of these is asked for when the quote leaves it open, and is under Change otherwise.
  const boardField = making && preview !== null && pieces.length === 0 && (
    <div className="grid gap-1.5 sm:col-span-2">
      <Label htmlFor={ids.board}>
        {roll ? "Roll grade" : "Board"}
        {boardRequired ? "" : " (optional)"}
      </Label>
      <BoardPicker
        id={ids.board}
        boards={preview.boards}
        isMatch={(b) => b.matches}
        required={boardRequired}
        {...(roll?.adds ? { empty: `${roll.code}, added when it converts` } : {})}
        value={boardChoice}
        invalid={boardMissing}
        onChange={setBoard}
      />
      <p className={cn("text-xs", boardMissing ? "text-destructive" : "text-muted-foreground")}>
        {preview.boardLabel ? `Quoted on ${preview.boardLabel}.${pricedOnText(boardPriced)} ` : ""}
        {boardMissing
          ? roll
            ? "Pick the roll grade the job is sheeted from."
            : "No RL One board matches it: pick the board to buy, so the job reaches Board to order."
          : board?.kind === "stock"
            ? "Cut from stock sheets."
            : board !== null
              ? board.matches && roll && roll.code !== null
                ? "Cut from a roll: the job counts in roll demand, and takes a roll on its Roll panel."
                : "Bought for the job on Board to order."
              : ""}
      </p>
      <BoardDifference text={difference} />
      {roll && board === null && <RollGradeNote roll={roll} />}
      {boardMissing && preview.board && (
        <MissingBoard board={preview.board} named={preview.boardLabel} onAdded={setBoard} />
      )}
    </div>
  );
  const innerField = making && preview?.innerBoard != null && (
    <div className="grid gap-1.5 sm:col-span-2">
      <Label htmlFor={ids.inner}>Inner sleeve board</Label>
      <BoardPicker
        id={ids.inner}
        boards={preview.boards}
        isMatch={matchOf(preview.innerBoard.matchingBoards)}
        required
        value={innerChoice}
        invalid={innerMissing}
        onChange={setInner}
      />
      <p className={cn("text-xs", innerMissing ? "text-destructive" : "text-muted-foreground")}>
        Quoted on {preview.innerBoard.boardLabel}.
        {innerMissing
          ? " No RL One board matches it: pick the board the sleeve is cut from."
          : `${pricedOnText(innerPriced)} The job sheet prints it with the sleeve.`}
      </p>
      <BoardDifference text={innerDifference} />
      {innerMissing && preview.innerBoard.board && (
        <MissingBoard
          board={preview.innerBoard.board}
          named={preview.innerBoard.boardLabel}
          onAdded={setInner}
        />
      )}
    </div>
  );
  const palletTypeField = making && preview !== null && (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={ids.palletType}>Pallet type</Label>
      <Select
        value={palletType ?? "none"}
        onValueChange={(v) => setPalletType(v === "none" ? null : v)}
      >
        <SelectTrigger id={ids.palletType} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Not set</SelectItem>
          {palletTypes
            .filter((t) => t.active || t.code === palletType)
            .map((t) => (
              <SelectItem key={t.code} value={t.code}>
                {t.description || t.code}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {palletType === null && (
        <p className="text-muted-foreground text-xs">
          {preview.palletSize !== "" && preview.suggestedPalletType === null
            ? `No pallet type matches the quote's ${preview.palletSize}. `
            : ""}
          Without a type its jobs are left out of Pallets to order.
        </p>
      )}
    </div>
  );
  const supplyField = (
    <div className="grid gap-1.5 sm:col-span-2">
      <Label htmlFor={ids.supply}>Supply</Label>
      <Select
        value={askSupply ? (supplyPicked ?? "") : supply}
        onValueChange={(v) => {
          if (v !== "") setSupply(v as Supply);
        }}
      >
        <SelectTrigger id={ids.supply} className="w-full">
          <SelectValue placeholder="Made here, or bought in?" />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(supplyLabels) as Array<Supply>).map((k) => (
            <SelectItem key={k} value={k}>
              {supplyLabels[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {making ? (
        askSupply && (
          <p className="text-muted-foreground text-xs">
            The quote has no board and no steps. Made here, its job waits for a route on Planning.
          </p>
        )
      ) : (
        <p className="text-muted-foreground text-xs">
          A bought-in item raises no job: its order line goes to purchasing, with the cost it was
          quoted on. It gets no board or route.
        </p>
      )}
    </div>
  );
  const addressField = AsyncResult.isSuccess(addressesResult) && (
    <div className="grid gap-1.5">
      <Label htmlFor={ids.address}>Delivery address</Label>
      <Select
        value={
          askAddress && addressPicked === undefined
            ? ""
            : addressId === null
              ? "none"
              : String(addressId)
        }
        onValueChange={(v) => {
          // Radix clears a value that leaves the list; that is nobody's choice.
          if (v !== "") setAddress(v === "none" ? null : Number(v));
        }}
      >
        <SelectTrigger id={ids.address} className="w-full">
          <SelectValue placeholder="Pick where it ships" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">The customer's own address</SelectItem>
          {addresses.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>
              {a.number} · {addressText(a)}
              {a.isDefault ? " (default)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {askAddress && (
        <p className="text-muted-foreground text-xs">
          The customer has {addresses.length} delivery addresses and none is marked as the default.
        </p>
      )}
    </div>
  );
  const piecesField = pieces.length > 0 && preview !== null && (
    <div className="grid gap-3 rounded-md border p-3" data-testid="convert-pieces">
      <p className="text-sm">
        {pieces.length === 1
          ? "Made of several of one piece, cut on its own job: the piece becomes an item, and this item a kit of them. Board to order buys the piece's board."
          : `Made of ${pieces.length} pieces, each cut on its own job: each becomes an item, and this item a kit of them. Board to order buys each piece's board.`}
      </p>
      {pieceBoards.map(({ piece, key, board: picked, priced: by, difference: other }) => {
        const id = `${ids.board}-${piece.key}`;
        const missing = piece.boardRequired && picked === null;
        return (
          <div key={piece.key} className="grid gap-1.5">
            <Label htmlFor={id}>
              {piece.label}
              <span className="text-muted-foreground font-normal">
                {" "}
                · {formatInteger(piece.perUnit)} a unit · {inchesText(piece.blankW)} ×{" "}
                {inchesText(piece.blankL)} in
              </span>
            </Label>
            <BoardPicker
              id={id}
              boards={preview.boards}
              isMatch={matchOf(piece.matchingBoards)}
              required={piece.boardRequired}
              value={key}
              invalid={missing}
              onChange={(v) => setPiece((current) => ({ ...current, [piece.key]: v }))}
            />
            {(piece.boardLabel || missing) && (
              <p className={cn("text-xs", missing ? "text-destructive" : "text-muted-foreground")}>
                {piece.boardLabel ? `Quoted on ${piece.boardLabel}.${pricedOnText(by)} ` : ""}
                {missing ? "No RL One board matches it: pick the board to buy." : ""}
              </p>
            )}
            <BoardDifference text={other} />
            {missing && piece.board && (
              <MissingBoard
                board={piece.board}
                named={piece.boardLabel}
                onAdded={(v) => setPiece((current) => ({ ...current, [piece.key]: v }))}
              />
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <form
      // A column, not a grid: a field that spans both columns under "Change" is asked for here too,
      // and in a grid it would make a second column of everything.
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {quote.specNo !== null && (
        <p className="bg-info-soft text-info-ink rounded-md px-3 py-2 text-sm">
          Already converted to{" "}
          <Link
            to="/specs/$specNo"
            params={{ specNo: String(quote.specNo) }}
            className="font-medium underline underline-offset-4"
          >
            item {convertedItem(quote, quote.specNo)}
          </Link>
          . Converting again makes another item.
        </p>
      )}

      {quote.specNo === null && earlierItem !== null && (
        <p className="bg-info-soft text-info-ink rounded-md px-3 py-2 text-sm">
          This makes a new version of{" "}
          <Link
            to="/specs/$specNo"
            params={{ specNo: earlierItem.specNo }}
            className="font-medium underline underline-offset-4"
          >
            item {earlierItem.specNo}
          </Link>
          , already made from quote {earlierItem.reference}. The version before it stays as it is.
        </p>
      )}
      {said.note !== "" && (
        <p
          role="note"
          aria-label="What they said yes to"
          className="bg-info-soft text-info-ink rounded-md px-3 py-2 text-sm whitespace-pre-wrap"
        >
          <span className="font-medium">They said yes to:</span> {said.note}
        </p>
      )}

      {doubts.length > 0 && (
        <div
          role="note"
          aria-label="Check before converting"
          className="bg-warning-soft text-warning-ink grid gap-1 rounded-md px-3 py-2 text-sm"
        >
          {doubts.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {quoteProblem.length > 0 && (
        <div
          role="note"
          aria-label="What the quote is missing"
          className="bg-critical-soft text-critical-ink grid gap-1 rounded-md px-3 py-2 text-sm"
        >
          <p className="font-medium">This quote can't be converted yet.</p>
          {quoteProblem.map((text) => (
            <p key={text}>{text}.</p>
          ))}
          <p>
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(quote.quoteNo) }}
              onClick={onClose}
              className="font-medium underline underline-offset-4"
            >
              Put it right on the quote
            </Link>
            {cannotPrice
              ? ": type the material's price, or pick a board a price book sells, and save."
              : ", and save it."}
          </p>
        </div>
      )}
      {quoteProblem.length === 0 && askNoCost && (
        <div
          role="note"
          aria-label="Prices with no cost behind them"
          className="bg-warning-soft text-warning-ink grid gap-2 rounded-md px-3 py-2 text-sm"
        >
          <p>
            The quote's material has no price ({unpricedWhy}), so the item's cost leaves it out. Its
            selling prices were {quote.approvedWithoutCost ? "approved without it" : "typed"}.{" "}
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(quote.quoteNo) }}
              onClick={onClose}
              className="font-medium underline underline-offset-4"
            >
              Put the material right on the quote
            </Link>
            , or convert it as it is.
          </p>
          <div className="flex items-center gap-3">
            <Checkbox
              id={ids.noCost}
              checked={acceptNoCost}
              onCheckedChange={(v) => setAcceptNoCost(v === true)}
            />
            <Label htmlFor={ids.noCost} className="cursor-pointer">
              Convert at the {quote.approvedWithoutCost ? "approved" : "typed"} prices
            </Label>
          </div>
        </div>
      )}

      {increase !== null && (
        <div
          role="note"
          aria-label="Price increase since this quote"
          className="bg-warning-soft text-warning-ink grid gap-2 rounded-md px-3 py-2 text-sm"
        >
          <p>
            {quote.customerName ?? "The customer"} has had a price increase since this quote's date
            ({formatDate(quote.quoteDate)}):{" "}
            {increase.increases
              .map(
                (i) => `${i.name}, ${increasePctText(i.pct)} from ${formatDate(i.effectiveDate)}`,
              )
              .join("; ")}
            . The quote's prices are from before it.
          </p>
          <div className="flex items-center gap-3">
            <Checkbox
              id={ids.increase}
              checked={withIncrease}
              onCheckedChange={(v) => setWithIncrease(v === true)}
            />
            <Label htmlFor={ids.increase} className="cursor-pointer">
              Convert with the increase ({increasePctText(increase.pct)})
            </Label>
          </div>
        </div>
      )}

      {twoPrices !== null && (
        <div className="grid gap-1.5">
          <Label htmlFor={ids.way}>Which price the customer took</Label>
          <Select
            value={otherPrice ? "other" : "own"}
            onValueChange={(v) => setOther(v === "other")}
          >
            <SelectTrigger id={ids.way} className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="own">{twoPrices.ownLabel}</SelectItem>
              <SelectItem value="other">{twoPrices.label}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs">
            The item, its route and the order are made at this price.
          </p>
        </div>
      )}

      {customer && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{customer.name}</span>
          <span className="text-muted-foreground">credit</span>
          <CreditStatusBadge status={customer.creditStatus} />
          {customer.creditStatus !== "clear" && (
            <span className="text-muted-foreground text-xs">{creditStatusHint(customer)}</span>
          )}
        </div>
      )}
      {onStop && canOrder && (
        <p className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm">
          {customer?.name} is on stop, so no order can be raised. The item can still be made ready.
        </p>
      )}
      {prospect && (
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-md px-3 py-2 text-sm">
          <span className="min-w-48 flex-1">
            {prospect.name} is a prospect. Convert it to a customer before raising its first order.
          </span>
          {canConvert && (
            <ConvertProspectDialog customer={prospect} onConverted={() => setConverted(true)} />
          )}
        </div>
      )}

      {withOrder ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <Label htmlFor={ids.qty}>Quantity</Label>
            <Input
              id={ids.qty}
              reads="quantity"
              inputMode="numeric"
              value={orderQty}
              aria-invalid={!qtyOk || !priceBreak || undefined}
              onChange={(e) => setOrderQty(e.target.value)}
            />
            {!qtyOk && orderQty.trim() !== "" && (
              <p className="text-destructive text-xs">{quantityProblem(orderQty)}.</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {breaks.map((b) => (
                <Button
                  key={b.seq}
                  type="button"
                  size="xs"
                  variant={qty === b.quantity ? "secondary" : "outline"}
                  aria-pressed={qty === b.quantity}
                  {...fillsBox}
                  onClick={() => {
                    setPickedSeq(b.seq);
                    setOrderQty(String(b.quantity));
                  }}
                >
                  {formatInteger(b.quantity)} @ {shownPrice(priced(b.unitPrice))}
                </Button>
              ))}
            </div>
            {qtyOk && !priceBreak && (
              <p className="text-destructive text-xs">
                The quote has no price for {formatInteger(qty)}.
              </p>
            )}
            {offerBelow}
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={ids.po}>Customer PO / reference</Label>
            <Input id={ids.po} value={poRef} onChange={(e) => setPoRef(e.target.value)} />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor={ids.date}>Required by</Label>
            <Input
              id={ids.date}
              type="date"
              value={requiredDate}
              onChange={(e) => setDate(e.target.value)}
            />
            {datePicked === undefined && leadDays === null && requiredDate === todayIso() && (
              <p className="text-warning-ink text-xs">
                Neither the quote nor Setup has a lead time, so this is today: type the date.
              </p>
            )}
            <ClosedDayHint dueOn={requiredDate} />
          </div>
          {quote.customerCode !== null && (
            <OrderPicker
              id={ids.addTo}
              customerCode={quote.customerCode}
              value={addTo}
              onChange={setAddTo}
            />
          )}
          {askAddress && <div className="sm:col-span-2">{addressField}</div>}
          {freightEach > 0 && (
            <div className="flex items-center gap-3 sm:col-span-2">
              <Checkbox
                id={ids.freight}
                checked={chargeFreight}
                onCheckedChange={(v) => setFreight(v === true)}
              />
              <Label htmlFor={ids.freight} className="cursor-pointer font-normal">
                Charge the quote's truck freight: {formatCadIn(qty * freightEach, currency)} (
                {shownPrice(freightEach)} each, not in the price)
              </Label>
            </div>
          )}
          <RequiredPoWarning customer={customer} customerPo={poRef} className="sm:col-span-2" />
          <DuplicatePoWarning
            customerCode={quote.customerCode ?? ""}
            customerPo={poRef}
            {...(addTo === null ? {} : { exceptOrderNo: addTo.orderNo })}
            className="sm:col-span-2"
          />
          {priceBreak && orderPrice !== null && (
            <p className="text-muted-foreground text-xs sm:col-span-2">
              Order value about{" "}
              {formatBreakTotalIn(
                // At a minimum the amount is what was quoted, whatever the price each rounds to.
                priceBreak.atMinimum && priceBreak.total !== null
                  ? {
                      quantity: qty,
                      unitPrice: orderPrice,
                      total:
                        (priceBreak.total / priceBreak.quantity) *
                        qty *
                        (withIncrease ? increase.factor : 1),
                      atMinimum: true,
                    }
                  : { quantity: qty, unitPrice: orderPrice, total: qty * orderPrice },
                currency,
              )}{" "}
              at {shownPrice(orderPrice)} each
              {quoted?.exact === undefined &&
                ` (the ${formatInteger(priceBreak.quantity)} break's price)`}
              {onceTotal > 0 &&
                `, + ${formatCadIn(onceTotal, currency)} once (${once.map((c) => c.label).join(", ")})`}
              .
              {usd &&
                (addTo === null
                  ? ` The order will be in ${orderCurrency}: these Canadian prices are converted at ${quote.usdSell === null ? "the rate on Setup" : `the quote's rate (÷ ${quote.usdSell})`}.`
                  : ` The order is in ${orderCurrency}: these Canadian prices are converted.`)}
            </p>
          )}
        </div>
      ) : (
        <div className="grid justify-items-start gap-2">
          <WaitsForApproval pieces={pieces.length} />
          {canOrder && !onStop && (
            <Button type="button" size="sm" variant="outline" onClick={() => setWithOrder(true)}>
              Raise the order too
            </Button>
          )}
        </div>
      )}

      {AsyncResult.isInitial(previewResult) && (
        <p className="text-muted-foreground text-sm">Reading the quote…</p>
      )}
      {AsyncResult.isFailure(previewResult) && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          Couldn't read what the quote holds. Converting picks the board and style that match it.
        </p>
      )}
      {askSupply && supplyField}
      {asked.board && boardField}
      {asked.inner && innerField}
      {asked.pieces && piecesField}
      {asked.palletType && palletTypeField}
      {kitted && (
        <fieldset className="grid gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Kit components</legend>
          <p className="text-muted-foreground text-xs">
            Check the items and bought-in parts that go into one kit and how many of each, as the
            quote has them: ordering the kit makes or takes each item and proposes the bought-in
            parts to the buyer. Set a part's supplier and buying terms on the item afterwards.
          </p>
          <PiecesNotMade quote={quote} quoted={quotedParts} onLeave={onClose} />
          <KitComponentsField
            rows={componentRows}
            customerCode={quote.customerCode}
            onChange={setComponentRows}
            seesCosts={seesCosts}
          />
          {componentError ? (
            <p className="text-destructive text-xs">{componentError}</p>
          ) : (
            withOrder &&
            componentsMissing && (
              <p className="text-destructive text-xs">
                List the kit's components to raise its order, or untick the order under Change and
                add them on the item.
              </p>
            )
          )}
        </fieldset>
      )}
      {preview !== null && preview.unconfirmedCharges.length > 0 && (
        <fieldset className="grid gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Charges to be confirmed</legend>
          <p className="text-muted-foreground text-xs">
            Quoted without an amount. Type what each costs the customer, or leave it blank: it is
            not charged until someone adds it to the order's charges.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {preview.unconfirmedCharges.map((c) => (
              <div key={c.key} className="grid gap-1.5">
                <Label htmlFor={`${ids.charge}-${c.key}`}>{c.label} ($)</Label>
                <PriceInput
                  twin={foreignTwin(currency)}
                  decimals={2}
                  id={`${ids.charge}-${c.key}`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="Not charged yet"
                  value={confirmed[c.key] ?? ""}
                  onChange={(e) => {
                    const { value } = e.target;
                    setConfirmed((now) => ({ ...now, [c.key]: value }));
                  }}
                />
              </div>
            ))}
          </div>
        </fieldset>
      )}
      {unrouted.length > 0 && (
        <StepMachines
          steps={unrouted}
          picked={machinePicked}
          onPick={(step, code) => setMachine((now) => ({ ...now, [step]: code }))}
        />
      )}

      <div className="grid gap-4 border-t pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="grid min-w-0 gap-1 text-sm">
            <p className="text-muted-foreground">
              <span className="text-foreground font-medium">From the quote:</span> {fromQuote}.
            </p>
            {making && pieces.length === 0 && board !== null && !asked.board && (
              <p className="text-muted-foreground" data-testid="convert-board">
                <span className="text-foreground font-medium">Board:</span>{" "}
                {board.kind === "stock"
                  ? "cut from sheets in stock"
                  : `bought from ${board.supplierName ?? board.supplierCode ?? "its supplier"}`}
                {boardPriced ? `; the quote was priced on ${boardPriced.supplier}` : ""}.
              </p>
            )}
            {making &&
              !asked.pieces &&
              pieceBoards.map((x) =>
                x.board === null ? null : (
                  <p key={x.piece.key} className="text-muted-foreground">
                    <span className="text-foreground font-medium">{x.piece.label}:</span>{" "}
                    {boardText(x.board)}
                    {x.priced ? `; priced on ${x.priced.supplier}` : ""}.
                  </p>
                ),
              )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={changing}
            onClick={() => setChanging(!changing)}
          >
            {changing ? "Hide" : "Change"}
          </Button>
        </div>
        {changing && (
          <div className="grid gap-5">
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-2 text-sm font-medium">
                Price breaks for the item{" "}
                <span className="text-muted-foreground font-normal">
                  ({chosen.size} of {breaks.length}
                  {breaks.length > MAX_SPEC_BREAKS ? `, at most ${MAX_SPEC_BREAKS}` : ""})
                </span>
              </legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {breaks.map((b) => {
                  const on = chosen.has(b.seq);
                  const id = `${ids.brk}-${b.seq}`;
                  return (
                    <label
                      key={b.seq}
                      htmlFor={id}
                      className="hover:bg-accent/50 flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm"
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        disabled={!on && atMax}
                        onCheckedChange={(v) => toggle(b.seq, v === true)}
                      />
                      <span className="tabular-nums">
                        <span className="font-medium">{formatInteger(b.quantity)}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          @ {shownPrice(priced(b.unitPrice))}
                        </span>
                      </span>
                      <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                        {total(
                          withIncrease && b.unitPrice !== null
                            ? (priced(b.unitPrice) ?? 0) * b.quantity
                            : b.total,
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              {!askSupply && supplyField}
              {!asked.board && boardField}
              {!asked.inner && innerField}
              {preview !== null && (
                <div className="grid gap-1.5">
                  <Label htmlFor={ids.style}>Style</Label>
                  <StylePicker
                    id={ids.style}
                    styles={styles}
                    value={styleId}
                    quoted={stylePicked === undefined ? quotedStyle : null}
                    quoteStyle={preview.style}
                    onChange={setStyle}
                  />
                  {stylePicked === undefined && quotedStyle !== null && quotedStyle.id === null && (
                    <p className="text-muted-foreground text-xs">
                      From the quote. RL One doesn't have it in {quotedStyle.fluteCode} yet:
                      converting adds it to Styles.
                    </p>
                  )}
                </div>
              )}
              {making && preview !== null && (
                <div className="grid gap-1.5">
                  <Label htmlFor={ids.pallet}>Pallet quantity</Label>
                  <Input
                    id={ids.pallet}
                    reads="quantity"
                    inputMode="numeric"
                    placeholder="Per pallet"
                    value={pallet}
                    aria-invalid={!palletOk || undefined}
                    onChange={(e) => setPallet(e.target.value)}
                  />
                  {!palletOk && (
                    <p className="text-destructive text-xs">{quantityProblem(pallet)}.</p>
                  )}
                  {quote.copy.palletPrice !== null && (
                    <p className="text-muted-foreground text-xs">
                      The item takes the quote's price per pallet:{" "}
                      {itemPalletPriceText(quote.copy.palletPrice, currency)}.
                    </p>
                  )}
                </div>
              )}
              {!asked.palletType && palletTypeField}
              {making && preview?.dieCut && (
                <div className="grid gap-1.5">
                  <Label htmlFor={ids.die}>Die number</Label>
                  <Input
                    id={ids.die}
                    placeholder="New die"
                    value={dieRef}
                    onChange={(e) => setDie(e.target.value)}
                  />
                </div>
              )}
              {preview !== null && preview.colours > 0 && making && (
                <p className="text-muted-foreground text-xs sm:col-span-2">
                  {printNote(preview.colours, preview.inkNames)}
                </p>
              )}
              {making && preview !== null && (
                <fieldset className="grid gap-2 sm:col-span-2">
                  <legend className="mb-1.5 text-sm font-medium">Tooling to order</legend>
                  {(preview.dieCut || newDie || preview.chargedTooling.die) && (
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={ids.newDie}
                        checked={newDie}
                        onCheckedChange={(v) => setNewDie(v === true)}
                      />
                      <Label htmlFor={ids.newDie} className="font-normal">
                        New die
                      </Label>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={ids.newPlates}
                      checked={newPlates}
                      onCheckedChange={(v) => setNewPlates(v === true)}
                    />
                    <Label htmlFor={ids.newPlates} className="font-normal">
                      New print plates
                    </Label>
                  </div>
                </fieldset>
              )}
            </div>
            {!asked.pieces && piecesField}
            {!askAddress && addressField}
            {canOrder && (
              <div className="flex items-center gap-3">
                <Checkbox
                  id={ids.order}
                  checked={withOrder}
                  disabled={onStop}
                  onCheckedChange={(v) => setWithOrder(v === true)}
                />
                <Label htmlFor={ids.order} className="cursor-pointer">
                  Also raise a sales order
                </Label>
              </div>
            )}
            {withOrder && making && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id={ids.boardDecision}
                  checked={boardDecision}
                  onCheckedChange={(v) => setBoardDecision(v === true)}
                />
                <Label htmlFor={ids.boardDecision} className="font-normal">
                  Send for a board decision: stock sheets or an order, and from which supplier
                </Label>
              </div>
            )}
          </div>
        )}
      </div>

      <Refusal id={`${ids.problem}-refusal`} message={refusal} />
      {problem !== null && (
        <div
          id={ids.problem}
          role="alert"
          className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm"
        >
          {problem}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="submit"
          // What the quote leaves open is known once it is read.
          disabled={pending || problem !== null || AsyncResult.isInitial(previewResult)}
          aria-describedby={problem !== null ? ids.problem : `${ids.problem}-refusal`}
        >
          {pending
            ? "Converting…"
            : addTo !== null
              ? `Add to order ${addTo.orderNo}`
              : withOrder
                ? "Create order"
                : "Create item"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * The order the item goes on: a new one, or an open one of the customer's, so several quotes won
 * on one PO are one order. Searched on the server, as a customer can have hundreds open.
 */
function OrderPicker({
  id,
  customerCode,
  value,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string;
  readonly value: SalesOrderSummary | null;
  readonly onChange: (order: SalesOrderSummary | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const search = useSettled(typed.trim());
  const pick = (order: SalesOrderSummary | null) => {
    if (order?.orderNo !== value?.orderNo) onChange(order);
    setOpen(false);
  };
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>Order</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">
              {value === null ? "A new order" : `Add to order ${orderText(value)}`}
            </span>
            <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
          <Command shouldFilter={false} picked={value === null ? undefined : String(value.orderNo)}>
            <CommandInput placeholder="Order number or PO" value={typed} onValueChange={setTyped} />
            <CommandList>
              {/* First in the list, so Enter would pick it over the order searched for. */}
              {typed.trim() === "" && (
                <CommandGroup>
                  <CommandItem value="new" onSelect={() => pick(null)}>
                    <CheckIcon className={cn("size-4", value !== null && "opacity-0")} />A new order
                  </CommandItem>
                </CommandGroup>
              )}
              {open && (
                <OpenOrders
                  customerCode={customerCode}
                  search={search}
                  settled={search === typed.trim()}
                  value={value}
                  onPick={pick}
                />
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value !== null && (
        <p className="text-muted-foreground text-xs">
          It goes on as another line, and ships to order {value.orderNo}'s address.
        </p>
      )}
    </div>
  );
}

const orderText = (order: SalesOrderSummary) =>
  `${order.orderNo}${order.customerPo === "" ? "" : ` · PO ${order.customerPo}`}`;

function OpenOrders({
  customerCode,
  search,
  settled,
  value,
  onPick,
}: {
  readonly customerCode: string;
  readonly search: string;
  /** Whether `search` has caught up with what is typed. */
  readonly settled: boolean;
  readonly value: SalesOrderSummary | null;
  readonly onPick: (order: SalesOrderSummary) => void;
}) {
  const result = useAtomValue(
    orderBookFirstPage({
      customerCode: customerCode as CustomerCode,
      status: "open",
      ...(search === "" ? {} : { search }),
    }),
  );
  // Until the list is of what is typed, Enter must not pick from the one before it.
  if (!settled || !AsyncResult.isSuccess(result)) {
    return (
      <p className="text-muted-foreground px-3 py-2 text-sm">
        {AsyncResult.isFailure(result) ? "Couldn't load the open orders." : "Loading…"}
      </p>
    );
  }
  const orders = (result.value as { readonly rows: ReadonlyArray<SalesOrderSummary> }).rows;
  if (orders.length === 0) {
    return (
      <p className="text-muted-foreground px-3 py-2 text-sm">
        {search === "" ? "The customer has no open orders." : "No open order matches."}
      </p>
    );
  }
  return (
    <CommandGroup heading="Add to an open order">
      {orders.map((order) => (
        <CommandItem
          key={order.orderNo}
          value={String(order.orderNo)}
          onSelect={() => onPick(order)}
        >
          <CheckIcon className={cn("size-4", value?.orderNo !== order.orderNo && "opacity-0")} />
          <span className="min-w-0 flex-1 truncate">{orderText(order)}</span>
          <span className="text-muted-foreground text-xs">
            {formatDate(order.orderDate)} · {order.lineCount}{" "}
            {order.lineCount === 1 ? "line" : "lines"}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/** Converting without an order leaves a pending spec: say who picks it up (1.3). */
function WaitsForApproval({ pieces }: { readonly pieces: number }) {
  const { can } = useAccess();
  return (
    <p className="text-muted-foreground text-sm">
      The item starts pending.{" "}
      {can("quotes.approve")
        ? "You can approve it: open it when it is made and press Approve."
        : `${whoCan("quotes.approve")} approves it on the item page.`}{" "}
      {can("orders.edit")
        ? "Then the order can be entered from the item."
        : `Then ${whoCan("orders.edit")} enters the order.`}
      {pieces > 0 ? " Approve its piece items too: a kit orders only approved components." : ""}
    </p>
  );
}
