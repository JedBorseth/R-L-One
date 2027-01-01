import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ATTACHMENT_ACCEPT,
  type Customer,
  type CustomerCode,
  canEditAttachments,
  type IsoDate,
  type OrderItem,
  type SalesOrder,
} from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleCheckIcon,
  FileCheckIcon,
  MapPinPlusIcon,
  OctagonXIcon,
  PaperclipIcon,
  PlusIcon,
  PrinterIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { Code, Page, PageHeader, Panel } from "@/components/app/page";
import { fileRefusal, RecordFiles } from "@/components/app/record-files";
import { CustomerContactSelect } from "@/components/customers/contact-select";
import {
  AccountTypeBadge,
  CashAccountBadge,
  CreditStatusBadge,
  creditStatusHint,
} from "@/components/customers/customer-meta";
import { DeliveryAddressDialog } from "@/components/customers/delivery-address-dialog";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { StandingInstructionsNote } from "@/components/customers/standing-instructions";
import { TaxProblemNote } from "@/components/customers/tax-warning";
import { useOpenCreditOverride } from "@/components/finance/use-credit-override";
import { JobLink, SpecLink } from "@/components/links";
import { BoardOrderedNotice } from "@/components/orders/board-ordered-notice";
import {
  DeliveryAddressSelect,
  useDeliveryAddresses,
} from "@/components/orders/delivery-address-select";
import {
  ClosedDayHint,
  DuplicatePoWarning,
  FutureOrderDateWarning,
  PastDueWarning,
  PoWarning,
} from "@/components/orders/po-warnings";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatMoney, todayIso } from "@/lib/format";
import { startHere, useLongForm } from "@/lib/long-form";
import { uploadAttachmentFile } from "@/rpc/attachments";
import { complaintsKey, linkComplaintAtom } from "@/rpc/complaints";
import { customerAtom } from "@/rpc/customers";
import { enterSalesOrderAtom, orderEntryKeys, orderItemsQuery } from "@/rpc/order-entry";
import { BoardAfterDueNotice, LatePlanNotice, OrderLineJobsProvider } from "../line-jobs";
import { Labelled } from "./line-card";
import { isDate } from "./line-draft";
import { LinesEditor } from "./lines-editor";
import { RepeatLines } from "./repeat-lines";
import { type PendingItem, useEntryLines } from "./use-entry-lines";

/** The earlier order a new one starts from, and which of its lines ("1,3"; all when left out). */
export interface RepeatOf {
  readonly orderNo: number;
  readonly lineNos: string | undefined;
}

/** An order just entered, and the files that could not be put on it. */
interface Entered {
  readonly order: SalesOrder;
  readonly notAttached: ReadonlyArray<string>;
  /** The complaint it is the redo for, and why it could not be linked to it; null when it was. */
  readonly complaint: { readonly no: number; readonly problem: string | null } | null;
}

/** Puts files on a saved order; returns why each that failed did. */
const attachFiles = async (orderNo: number, files: ReadonlyArray<File>) => {
  const problems: Array<string> = [];
  for (const file of files) {
    const result = await uploadAttachmentFile(
      { kind: "salesOrder", key: String(orderNo), fileName: file.name.slice(-200) },
      file,
    );
    if (!result.ok) problems.push(`${file.name}: ${result.message}`);
  }
  return problems;
};

/**
 * Enter a customer's order (docs/sales.md, "Order entry"): the customer and their PO, then a
 * line per job. `customer` and `specNo` start it from the customer's record or a spec, and
 * `repeat` from the lines of an earlier order. The first one entered is linked to `complaintNo`
 * as its redo.
 */
export function NewOrder({
  customer: initialCustomer,
  specNo,
  repeat,
  complaintNo,
}: {
  readonly customer: string | undefined;
  readonly specNo: string | undefined;
  readonly repeat: RepeatOf | undefined;
  readonly complaintNo?: number | undefined;
}) {
  const [code, setCode] = useState<string | null>(initialCustomer ?? null);
  const [entered, setEntered] = useState<Entered | null>(null);
  /** A new form for each order, so "Enter another" starts clean. */
  const [round, setRound] = useState(0);
  if (entered) {
    const again = (customerCode: string | null) => {
      setCode(customerCode);
      setEntered(null);
      setRound((n) => n + 1);
    };
    return <OrderEntered {...entered} onAgain={again} />;
  }
  return (
    <OrderForm
      key={round}
      code={code}
      onCode={setCode}
      specNo={round === 0 ? specNo : undefined}
      repeat={round === 0 ? repeat : undefined}
      complaintNo={round === 0 ? complaintNo : undefined}
      onEntered={setEntered}
    />
  );
}

function OrderForm({
  code,
  onCode,
  specNo,
  repeat,
  complaintNo,
  onEntered,
}: {
  readonly code: string | null;
  readonly onCode: (code: string | null) => void;
  readonly specNo: string | undefined;
  readonly repeat: RepeatOf | undefined;
  readonly complaintNo: number | undefined;
  readonly onEntered: (entered: Entered) => void;
}) {
  const id = useId();
  const [orderDate, setOrderDate] = useState(todayIso());
  /** The day the customer wants the order; the proposed due date until someone types one. */
  const [requiredBy, setRequiredBy] = useState<string | undefined>(undefined);
  // One started from an item or an earlier order has its lines; any other, an empty one to type.
  const entry = useEntryLines(orderDate, {
    requiredBy,
    startBlank: specNo === undefined && repeat === undefined,
  });
  const hasLines = entry.lines.length + entry.waiting.length > 0;
  const poRef = useRef<HTMLInputElement>(null);
  /** A customer was just picked: the cursor goes on to the PO. */
  const pickedHere = useRef(false);
  const customerField = (
    // `min-w-0`: a long name is cut in its own box, not run under Customer PO.
    <div
      className="w-60 min-w-0"
      title={hasLines ? "Remove the lines to pick another customer" : undefined}
    >
      <Labelled label="Customer" id={`${id}-customer`} className="grid-cols-1">
        <CustomerPicker
          id={`${id}-customer`}
          value={code}
          onChange={(next) => {
            pickedHere.current = true;
            onCode(next);
          }}
          onClosed={(event) => {
            // On to the PO, not back to the picker.
            if (!pickedHere.current || !poRef.current) return;
            pickedHere.current = false;
            event.preventDefault();
            poRef.current.focus();
          }}
          className="w-full min-w-0"
          allowNone={false}
          buyersOnly
          placeholder="Pick a customer"
          disabled={hasLines}
        />
      </Labelled>
    </div>
  );
  return (
    <Page>
      <PageHeader
        eyebrow="Sales orders"
        title="New order"
        {...(complaintNo === undefined
          ? {}
          : {
              description: `The redo for complaint ${complaintNo}: it is linked when you enter the order. Check the quantities and prices.`,
            })}
      />
      {code ? (
        <OrderDetails
          code={code}
          customerField={customerField}
          onConverted={(c) => onCode(c.code)}
          specNo={specNo}
          repeat={repeat}
          complaintNo={complaintNo}
          entry={entry}
          orderDate={orderDate}
          onOrderDate={setOrderDate}
          requiredBy={requiredBy}
          onRequiredBy={setRequiredBy}
          onEntered={onEntered}
          poRef={poRef}
          pickedHere={pickedHere}
        />
      ) : (
        <Panel className="max-w-[60rem]">
          <div ref={startHere}>{customerField}</div>
        </Panel>
      )}
    </Page>
  );
}

/**
 * Why the account cannot order now, or null. The server refuses the same two; an account on
 * stop with an unused credit override (PCKs017) may order once.
 */
const blockedReason = (customer: Customer | undefined, overridden = false) =>
  customer === undefined
    ? null
    : customer.accountType === "prospect"
      ? "Convert the prospect to a customer before saving its first order."
      : customer.creditStatus === "on_stop" && !overridden
        ? "The account is on stop, so it can't take orders. Accounts can lift the stop on the customer's record, or add a credit override to let one order through."
        : null;

const useCustomer = (code: string) => {
  const result = useAtomValue(customerAtom(code as CustomerCode));
  return {
    customer: AsyncResult.isSuccess(result) ? result.value : undefined,
    failed: AsyncResult.isFailure(result),
  };
};

/** Credit status, limit and cash account, with what each means. Shown; only on stop blocks. */
function AccountFacts({
  code,
  onConverted,
}: {
  readonly code: string;
  readonly onConverted: (customer: Customer) => void;
}) {
  const { customer, failed } = useCustomer(code);
  const canConvert = useAccess().canCall("convertProspect");
  const override = useOpenCreditOverride(code, "order", customer?.creditStatus === "on_stop");
  if (failed) {
    return (
      <p role="alert" className="text-destructive text-sm">
        Customer {code} couldn't be loaded.
      </p>
    );
  }
  if (!customer) return <Skeleton className="h-6 w-64" />;
  const prospect = customer.accountType === "prospect";
  const stopped = customer.creditStatus === "on_stop";
  return (
    <div className="grid min-w-0 max-w-md gap-1.5 text-sm" data-testid="account-facts">
      <div className="flex flex-wrap items-center gap-2">
        {prospect && <AccountTypeBadge type="prospect" />}
        <CreditStatusBadge status={customer.creditStatus} />
        {customer.cashAccount && <CashAccountBadge />}
        <span className="text-muted-foreground">
          {customer.creditLimit > 0
            ? `Credit limit ${formatMoney(customer.creditLimit)}`
            : "No credit limit set"}
        </span>
      </div>
      {customer.creditStatus !== "clear" && (
        <p className="text-muted-foreground flex gap-1.5">
          {stopped ? (
            <OctagonXIcon className="text-critical-ink mt-0.5 size-4 shrink-0" aria-hidden />
          ) : (
            <TriangleAlertIcon className="text-warning-ink mt-0.5 size-4 shrink-0" aria-hidden />
          )}
          {creditStatusHint(customer)}
        </p>
      )}
      {stopped && override !== null && (
        <p className="text-warning-ink flex gap-1.5" data-testid="credit-override">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />A credit override lets
          one order through ({override.createdBy || "accounts"}: {override.reason}).
        </p>
      )}
      <StandingInstructionsNote text={customer.deliveryInstructions} compact />
      {prospect && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">
            A prospect becomes a customer with its first order.
          </span>
          {canConvert && <ConvertProspectDialog customer={customer} onConverted={onConverted} />}
        </div>
      )}
    </div>
  );
}

function OrderDetails({
  code,
  customerField,
  onConverted,
  specNo,
  repeat,
  complaintNo,
  entry,
  orderDate,
  onOrderDate,
  requiredBy,
  onRequiredBy,
  onEntered,
  poRef,
  pickedHere,
}: {
  readonly poRef: RefObject<HTMLInputElement | null>;
  readonly pickedHere: RefObject<boolean>;
  readonly code: string;
  /** The customer picker, first in the header. */
  readonly customerField: ReactNode;
  readonly onConverted: (customer: Customer) => void;
  readonly specNo: string | undefined;
  readonly repeat: RepeatOf | undefined;
  readonly complaintNo: number | undefined;
  readonly entry: ReturnType<typeof useEntryLines>;
  readonly orderDate: string;
  readonly onOrderDate: (date: string) => void;
  readonly requiredBy: string | undefined;
  readonly onRequiredBy: (date: string) => void;
  readonly onEntered: (entered: Entered) => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const enter = useAtomSet(enterSalesOrderAtom, { mode: "promiseExit" });
  const link = useAtomSet(linkComplaintAtom, { mode: "promiseExit" });
  const { customer } = useCustomer(code);
  const { selling } = useCadRates();
  const overridden =
    useOpenCreditOverride(code, "order", customer?.creditStatus === "on_stop") !== null;
  const addresses = useDeliveryAddresses(code);
  const [customerPo, setCustomerPo] = useState("");
  const [instructions, setInstructions] = useState("");
  const [contactId, setContactId] = useState<number | null>(null);
  const { can, canCall } = useAccess();
  const seesContacts = canCall("listContacts");
  /** The customer's PO as they sent it, put on the order once it is saved. */
  const [files, setFiles] = useState<ReadonlyArray<File>>([]);
  /** Undefined until someone picks one: the default address, else the first spec's usual one. */
  const [picked, setPicked] = useState<number | null | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const longForm = useLongForm(pending);
  /** Saving once with no PO for a customer that requires one warns; saving again goes ahead. */
  const [poWarned, setPoWarned] = useState(false);
  // The first customer picked opens the rest of the form, and the picker it was picked in goes:
  // without this the cursor fell to the top of the page. Opened with a customer, it starts there too.
  useEffect(() => {
    if (pickedHere.current) poRef.current?.focus();
    pickedHere.current = false;
    return startHere(poRef.current?.parentElement ?? null);
  }, [pickedHere, poRef]);
  const leaving = useRef(false);
  const canAddAddress = canCall("createDeliveryAddress");
  const poMissing = customer?.poRequired === true && customerPo.trim() === "";

  // Another customer has other addresses and contacts.
  const [pickedFor, setPickedFor] = useState(code);
  if (pickedFor !== code) {
    setPickedFor(code);
    setPicked(undefined);
    setContactId(null);
  }
  const usual =
    addresses?.find((a) => a.isDefault && a.active)?.id ??
    entry.lines[0]?.item.deliveryAddressId ??
    null;
  const deliveryAddressId = picked === undefined ? usual : picked;
  const shipTo = addresses?.find((a) => a.id === deliveryAddressId);

  const save = async () => {
    const collected = entry.collect();
    if (!collected || !isDate(orderDate) || blockedReason(customer, overridden) !== null) return;
    if (poMissing && !poWarned) {
      setPoWarned(true);
      poRef.current?.focus();
      return;
    }
    setPending(true);
    const exit = await enter({
      payload: {
        customerCode: code,
        orderDate: orderDate as IsoDate,
        deliveryAddressId,
        ...(customerPo.trim() ? { customerPo: customerPo.trim() } : {}),
        ...(instructions.trim() ? { specialInstructions: instructions.trim() } : {}),
        ...(contactId === null ? {} : { contactId }),
        ...collected,
      },
      reactivityKeys: orderEntryKeys,
    });
    if (Exit.isSuccess(exit)) {
      leaving.current = true;
      // The order is saved: a file that fails is said on the next screen, which takes it again.
      const notAttached = await attachFiles(exit.value.orderNo, files);
      const linked =
        complaintNo === undefined
          ? null
          : await link({
              payload: { complaintNo, kind: "order", no: exit.value.orderNo },
              reactivityKeys: [complaintsKey],
            });
      onEntered({
        order: exit.value,
        notAttached,
        complaint:
          complaintNo === undefined || linked === null
            ? null
            : { no: complaintNo, problem: describeExit(linked) },
      });
    } else {
      setPending(false);
      entry.fail(exit);
    }
  };

  return (
    <form
      {...longForm}
      noValidate
      className="grid max-w-[60rem] gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) void save();
      }}
    >
      <Panel contentClassName="grid gap-2">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          {customerField}
          <Labelled
            label="Customer PO"
            id={`${id}-po`}
            className="w-36"
            hint={
              poMissing && !poWarned
                ? `${customer?.name} needs a PO number on every order.`
                : undefined
            }
          >
            <Input
              ref={poRef}
              id={`${id}-po`}
              value={customerPo}
              onChange={(e) => setCustomerPo(e.target.value)}
              autoComplete="off"
              maxLength={60}
              placeholder={customer?.poRequired ? "Required" : "From their order"}
              aria-invalid={(poMissing && poWarned) || undefined}
            />
          </Labelled>
          <Labelled
            label="Required by"
            id={`${id}-required`}
            className="w-36"
            hint={
              isDate(requiredBy ?? entry.proposedDue)
                ? undefined
                : `Lines are due ${formatDate(entry.proposedDue)} until you pick a date`
            }
          >
            <Input
              id={`${id}-required`}
              type="date"
              value={requiredBy ?? entry.proposedDue}
              title="The day the customer wants it. Every line is due then unless you change the line"
              onChange={(e) => onRequiredBy(e.target.value)}
            />
          </Labelled>
          <Labelled label="Deliver to" id={`${id}-address`} className="min-w-64 flex-1">
            <div className="flex min-w-0 gap-1.5">
              <div className="min-w-0 flex-1">
                <DeliveryAddressSelect
                  id={`${id}-address`}
                  customerCode={code}
                  value={deliveryAddressId}
                  onChange={setPicked}
                />
              </div>
              {canAddAddress && (
                <DeliveryAddressDialog
                  customerCode={code as CustomerCode}
                  trigger={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-(--control-h) shrink-0"
                      aria-label="New address"
                      title="New address"
                    >
                      <MapPinPlusIcon />
                    </Button>
                  }
                  onSaved={(address) => setPicked(address.id)}
                />
              )}
            </div>
          </Labelled>
        </div>
        {poMissing && poWarned && (
          <PoWarning>
            No PO number: {customer?.name} asks for one on every order. Enter it, or press Enter
            order again to save without it.
          </PoWarning>
        )}
        <DuplicatePoWarning customerCode={code} customerPo={customerPo} />
        {customer !== undefined &&
          customer.accountType !== "prospect" &&
          (deliveryAddressId === null || shipTo !== undefined) && (
            <TaxProblemNote customerCode={code} address={shipTo ?? null} on="order" />
          )}
        <FutureOrderDateWarning orderDate={orderDate} dueField="Required by" />
        {/* The lines due then say so themselves. */}
        {!entry.lines.some((line) => line.dueOn === requiredBy) && (
          <PastDueWarning dueOn={requiredBy ?? ""} what="The required-by date" />
        )}
        <ClosedDayHint dueOn={requiredBy ?? entry.proposedDue} what="Required by" />
        {canEditAttachments("salesOrder", can) && <PoFiles files={files} onChange={setFiles} />}
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
          <AccountFacts code={code} onConverted={onConverted} />
          <Labelled
            label="Order date"
            id={`${id}-date`}
            className="w-36"
            hint={isDate(orderDate) ? undefined : "Pick the order date"}
          >
            <Input
              id={`${id}-date`}
              type="date"
              value={orderDate}
              title="Prices are as of this date, and new lines are due from it"
              aria-invalid={!isDate(orderDate)}
              onChange={(e) => onOrderDate(e.target.value)}
            />
          </Labelled>
          {seesContacts && (
            <Labelled label="Ordered by" id={`${id}-contact`} className="w-48">
              <CustomerContactSelect
                id={`${id}-contact`}
                label="Ordered by"
                customerCode={code as CustomerCode}
                value={contactId}
                onChange={setContactId}
              />
            </Labelled>
          )}
          <Labelled
            label="Special instructions"
            id={`${id}-instructions`}
            className="min-w-56 flex-1"
          >
            <Textarea
              id={`${id}-instructions`}
              rows={1}
              className="min-h-(--control-h) py-1"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </Labelled>
        </div>
      </Panel>
      {specNo !== undefined && (
        <FirstSpec code={code} specNo={specNo} onItem={entry.add} onWait={entry.wait} />
      )}
      {repeat !== undefined && (
        <RepeatLines
          code={code}
          orderNo={repeat.orderNo}
          lineNos={repeat.lineNos}
          onLine={entry.add}
          onShipTo={setPicked}
        />
      )}
      <LinesEditor
        entry={entry}
        customerCode={code}
        currency={selling(customer)}
        deliveryAddressId={deliveryAddressId}
        orderDate={orderDate}
        blocked={blockedReason(customer, overridden)}
        pending={pending}
        saveLabel="Enter order"
        onCancel={() => void navigate({ to: "/orders" })}
      />
      <LeaveGuard
        shouldBlock={() =>
          !leaving.current &&
          (entry.dirty ||
            files.length > 0 ||
            customerPo.trim() !== "" ||
            instructions.trim() !== "" ||
            contactId !== null ||
            picked !== undefined ||
            requiredBy !== undefined)
        }
        description="This order has not been entered. Leaving now throws it away."
      />
    </form>
  );
}

/** Picks the customer's PO (or anything sent with it) to keep on the order's Files. */
function PoFiles({
  files,
  onChange,
}: {
  readonly files: ReadonlyArray<File>;
  readonly onChange: (files: ReadonlyArray<File>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const pick = (picked: ReadonlyArray<File>) => {
    setProblems(picked.flatMap((f) => fileRefusal(f) ?? []));
    onChange([...files, ...picked.filter((f) => fileRefusal(f) === null)]);
    if (input.current) input.current.value = "";
  };
  return (
    <div className="grid gap-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <PaperclipIcon />
          Attach the customer's PO
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          className="sr-only"
          aria-label="Customer's PO file"
          tabIndex={-1}
          onChange={(e) => pick(Array.from(e.target.files ?? []))}
        />
        {files.map((file, i) => (
          <span
            key={`${i}-${file.name}`}
            className="bg-muted flex max-w-72 items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2"
          >
            <span className="truncate">{file.name}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-5"
              aria-label={`Remove ${file.name}`}
              onClick={() => onChange(files.filter((_, at) => at !== i))}
            >
              <XIcon className="size-3.5" />
            </Button>
          </span>
        ))}
      </div>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      ))}
    </div>
  );
}

/** Puts the spec the order was started from on its first line, once. */
function FirstSpec({
  code,
  specNo,
  onItem,
  onWait,
}: {
  readonly code: string;
  readonly specNo: string;
  readonly onItem: (item: OrderItem) => void;
  /** Its item isn't approved, and the user can't approve it: a line waits for whoever can. */
  readonly onWait: (item: PendingItem) => void;
}) {
  const canApprove = useAccess().can("quotes.approve");
  const result = useAtomValue(orderItemsQuery({ customerCode: code, specNo }));
  const done = useRef(false);
  const item = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  useEffect(() => {
    if (!item || done.current) return;
    done.current = true;
    onItem(item);
  }, [item, onItem]);
  const missing = AsyncResult.isSuccess(result) && result.value.length === 0;
  const wait = useEffectEvent(() => onWait({ specNo, number: specNo, description: "" }));
  useEffect(() => {
    if (!missing || canApprove || done.current) return;
    done.current = true;
    wait();
  }, [missing, canApprove]);
  if (!missing || !canApprove || done.current) return null;
  return (
    <p role="note" className="text-warning-ink text-sm">
      Item <SpecLink specNo={specNo} /> has no approved or live version for this customer, so it
      can't be ordered yet. Open it to approve it.
    </p>
  );
}

/** What was raised, and where to go next: the acknowledgement first. */
function OrderEntered({
  order,
  notAttached,
  complaint,
  onAgain,
}: {
  readonly order: SalesOrder;
  readonly notAttached: ReadonlyArray<string>;
  readonly complaint: Entered["complaint"];
  readonly onAgain: (customerCode: string | null) => void;
}) {
  const { unitPrice } = usePriceUnits();
  const { canCall } = useAccess();
  const params = { orderNo: String(order.orderNo) };
  const jobs = order.lines.flatMap((line) =>
    line.worksOrderNo === null ? [] : [line.worksOrderNo],
  );
  return (
    <Page>
      <PageHeader
        eyebrow="Sales orders"
        title={
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <CircleCheckIcon className="text-success-ink size-6" aria-hidden />
            Order {order.orderNo} entered
          </span>
        }
        description={`${order.customerName}${order.customerPo ? ` · PO ${order.customerPo}` : ""}`}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/orders/$orderNo" params={params}>
                Open order
              </Link>
            </Button>
            {jobs.length > 0 && canCall("markJobSheetPrinted") && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/production/print" search={{ wos: jobs.join(",") }}>
                  <PrinterIcon />
                  {jobs.length === 1 ? "Print job sheet" : `Print ${jobs.length} job sheets`}
                </Link>
              </Button>
            )}
            <Button size="sm" asChild>
              <Link to="/orders/$orderNo/acknowledgement" params={params}>
                <FileCheckIcon />
                Order acknowledgement
              </Link>
            </Button>
          </>
        }
      />
      {notAttached.length > 0 && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm"
        >
          <p>The order is saved, but not every file is on it. Upload it again below.</p>
          {notAttached.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </div>
      )}
      {complaint !== null && (
        <p
          role={complaint.problem === null ? "status" : "alert"}
          className={
            complaint.problem === null
              ? "text-sm"
              : "bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm"
          }
        >
          {complaint.problem === null
            ? "Linked as the redo for "
            : `The order is saved, but it couldn't be linked: ${complaint.problem} Link it on `}
          <Link
            to="/complaints/$complaintNo"
            params={{ complaintNo: String(complaint.no) }}
            className="font-medium underline underline-offset-2"
          >
            complaint {complaint.no}
          </Link>
          .
        </p>
      )}
      <OrderLineJobsProvider orderNo={order.orderNo}>
        <LatePlanNotice lines={order.lines} />
        <BoardAfterDueNotice lines={order.lines} />
      </OrderLineJobsProvider>
      <BoardOrderedNotice orderNo={order.orderNo} />
      <Panel title="Lines">
        <ul className="divide-border/70 -my-2 divide-y text-sm">
          {order.lines.map((line) => (
            <li key={line.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
              {line.specNo !== null && canCall("getSpec") ? (
                <SpecLink specNo={line.specNo} versionNo={line.versionNo}>
                  {line.partNo}
                </SpecLink>
              ) : (
                <Code>{line.partNo}</Code>
              )}
              <span className="min-w-40 flex-1 truncate">{line.description}</span>
              <span className="tabular">
                {formatInteger(line.quantity)} at{" "}
                {line.price === null ? "no price" : unitPrice(line.price, line.priceUnitCode, line)}
              </span>
              <span className="tabular">due {formatDate(line.dueOn)}</span>
              <span className="text-muted-foreground">
                {line.worksOrderNo === null ? (
                  "No job"
                ) : (
                  <>
                    Job{" "}
                    {canCall("getWorksOrder") ? (
                      <JobLink woNo={line.worksOrderNo} />
                    ) : (
                      <Code>{line.worksOrderNo}</Code>
                    )}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <RecordFiles
        kind="salesOrder"
        recordKey={String(order.orderNo)}
        description="The customer's PO and anything else to keep with the order"
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => onAgain(order.customerCode)}>
          <PlusIcon />
          Another for {order.customerName}
        </Button>
        <Button variant="outline" size="sm" onClick={() => onAgain(null)}>
          <PlusIcon />
          Order for another customer
        </Button>
      </div>
    </Page>
  );
}
