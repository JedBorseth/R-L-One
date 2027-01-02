import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type CustomerRequest,
  customerIntake,
  type IsoDate,
  intakeSizeText,
  type QuoteTypeId,
} from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, CalculatorIcon, ShoppingCartIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page as AppPage, PageHeader, Panel } from "@/components/app/page";
import { KeepOpen } from "@/components/confirm";
import { kindLabel, RequestStatusBadge } from "@/components/customer-requests/model";
import { DetailList } from "@/components/detail-list";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { isDay } from "@/components/finance/closed-date";
import { CustomerLink, OrderLink, QuoteLink, SpecLink } from "@/components/links";
import {
  ClosedDayHint,
  DuplicatePoWarning,
  PastDueWarning,
  PoWarning,
  RequiredPoWarning,
} from "@/components/orders/po-warnings";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { QuoteTypePicker } from "@/components/quotes/type-picker";
import { LabelledInput } from "@/components/setup/setup-parts";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, qty, text } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { queryIf } from "@/rpc/allowed";
import { customerAtom } from "@/rpc/customers";
import {
  acceptOrderRequestAtom,
  acceptQuoteRequestAtom,
  customerRequestQuery,
  decideKeys,
  declineCustomerRequestAtom,
} from "@/rpc/portal-requests";

export const Route = createFileRoute("/_staff/customer-requests/$id")({
  component: CustomerRequestPage,
});

const REPLY_MAX = 1000;

/**
 * One customer request (OrderlineBOX PCKt022r / PCKt023r): what the customer asked for and
 * who asked. Staff turn it into a quote or an order, under the normal rules, or decline it;
 * the customer reads the outcome and the reply on their page.
 */
function CustomerRequestPage() {
  const { id } = Route.useParams();
  const title = `Customer request ${id}`;
  return (
    <QueryView
      atom={customerRequestQuery(recordNo(id))}
      loading={<DetailPageSkeleton title={title} />}
    >
      {(request) => <RequestView request={request} />}
    </QueryView>
  );
}

function RequestView({ request: r }: { readonly request: CustomerRequest }) {
  const { canCall } = useAccess();
  const [dialog, setDialog] = useState<"accept" | "decline" | null>(null);
  const canAccept = canCall(r.kind === "quote" ? "acceptQuoteRequest" : "acceptOrderRequest");
  const dialogProps = (name: "accept" | "decline") => ({
    request: r,
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });
  return (
    <AppPage>
      <PageHeader
        eyebrow={
          <Link
            to="/customer-requests"
            className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            Customer requests
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {kindLabel[r.kind]} request {r.id}
            <RequestStatusBadge status={r.status} />
          </span>
        }
        description={`${r.customerName} · received ${dateTime(r.createdAt)}`}
        actions={
          r.status === "new" &&
          canAccept && (
            <>
              <Button variant="outline" size="sm" onClick={() => setDialog("decline")}>
                <XIcon />
                Decline
              </Button>
              <Button size="sm" onClick={() => setDialog("accept")}>
                {r.kind === "quote" ? <CalculatorIcon /> : <ShoppingCartIcon />}
                {r.kind === "quote" ? "Create quote" : "Create order"}
              </Button>
            </>
          )
        }
      />
      <Panel title="Customer">
        <DetailList
          items={[
            [
              "Account",
              <span key="a" className="flex flex-wrap items-center gap-2">
                <CustomerLink code={r.customerCode}>{r.customerName}</CustomerLink>
                <StatusBadge status={r.creditStatus} kind="customer" />
              </span>,
            ],
            ["Asked by", r.contactName],
            ["Email", text(r.contactEmail)],
            ["Phone", text(r.contactPhone)],
            ["Through link", `/s/${r.statusLinkHint}…`],
          ]}
        />
        {r.creditStatus === "on_stop" && r.status === "new" && (
          <p role="note" className="text-warning-ink mt-3 text-sm">
            The account is on stop: an order can't be raised until Accounts lift the stop.
          </p>
        )}
      </Panel>
      <Panel title={r.kind === "quote" ? "What they want quoted" : "What they want to order"}>
        <DetailList items={r.kind === "quote" ? quoteItems(r) : orderItems(r)} />
      </Panel>
      {r.status !== "new" && (
        <Panel title="Decision">
          <DetailList
            items={[
              ["Decided", `${dateTime(r.decidedAt)}${r.decidedBy ? ` by ${r.decidedBy}` : ""}`],
              [
                "Became",
                r.quoteNo !== null ? (
                  <QuoteLink key="q" quoteNo={r.quoteNo}>
                    Quote {r.quoteNo}
                  </QuoteLink>
                ) : r.orderNo !== null ? (
                  <OrderLink key="o" orderNo={r.orderNo}>
                    Order {r.orderNo}
                  </OrderLink>
                ) : (
                  "Nothing (declined)"
                ),
              ],
              ["Reply to the customer", text(r.reply)],
            ]}
          />
        </Panel>
      )}
      {r.kind === "quote" ? (
        <AcceptQuoteDialog {...dialogProps("accept")} />
      ) : (
        <AcceptOrderDialog {...dialogProps("accept")} />
      )}
      <DeclineDialog {...dialogProps("decline")} />
    </AppPage>
  );
}

const quoteItems = (r: CustomerRequest) =>
  [
    ["What it is", r.description],
    ["Quantities", r.quantities.map(qty).join(", ")],
    ["Style", text(r.style)],
    ["Board grade", text(r.boardGrade)],
    ["Dimensions", text(r.dimensions)],
    ["Colours", text(r.colours)],
    ["Closure", text(r.closure)],
    ["Their reference", text(r.customerRef)],
    ["Notes", text(r.notes)],
  ] as const;

const orderItems = (r: CustomerRequest) =>
  [
    [
      "Item",
      r.specNo ? (
        <span key="i">
          <SpecLink specNo={r.specNo} /> {r.itemDescription}
        </span>
      ) : (
        "—"
      ),
    ],
    ["Quantity", qty(r.quantities[0])],
    ["Their PO", text(r.customerPo)],
    ["Wanted by", date(r.wantedOn)],
    ["Notes", text(r.notes)],
  ] as const;

interface DecisionDialog {
  readonly request: CustomerRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * Decides a request and answers with the number of what it made (`madeNo`), or null when it was
 * refused, which it says under `failed`.
 */
function useDecision<Payload, E>(
  atom: Atom.AtomResultFn<
    { readonly payload: Payload; readonly reactivityKeys?: ReadonlyArray<unknown> | undefined },
    CustomerRequest,
    E
  >,
  madeNo: (decided: CustomerRequest) => number | null,
  failed: string,
) {
  const decide = useAtomSet(atom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const run = async (payload: Payload) => {
    setPending(true);
    const exit = await decide({ payload, reactivityKeys: decideKeys });
    setPending(false);
    const made = Exit.isSuccess(exit) ? madeNo(exit.value) : null;
    if (made === null) toast.error(failed, { description: describeExit(exit) });
    return made;
  };
  return { pending, run };
}

/** The reply to send along, left out when there is none. */
const replyOf = (reply: string) => (reply.trim() ? { reply: reply.trim() } : {});

function ReplyField({
  value,
  onChange,
  required = false,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
}) {
  const id = useId();
  return (
    <Labelled
      tight
      id={id}
      label={required ? "Reply to the customer" : "Reply to the customer (optional)"}
    >
      <Textarea
        id={id}
        value={value}
        maxLength={REPLY_MAX}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Shown on their status page"
      />
    </Labelled>
  );
}

function AcceptQuoteDialog({ request, open, onOpenChange }: DecisionDialog) {
  const accept = useDecision(
    acceptQuoteRequestAtom,
    (decided) => decided.quoteNo,
    "Couldn't start the quote",
  );
  const navigate = useNavigate();
  const [reply, setReply] = useState("");
  const [picked, setPicked] = useState<QuoteTypeId | null>(null);
  const pick = async (quoteType: QuoteTypeId) => {
    setPicked(quoteType);
    const quoteNo = await accept.run({ id: request.id, quoteType, ...replyOf(reply) });
    if (quoteNo === null) return;
    toast.success(`Quote ${quoteNo} started`);
    onOpenChange(false);
    await navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(quoteNo) } });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHead title={<>Create a quote from request {request.id}</>}>
          Pick the type of quote. It starts for {request.customerName}, titled with what they asked
          for and with the request in its internal notes; price it and send it as usual.
        </DialogHead>
        <CarriedOver request={request} />
        <ReplyField value={reply} onChange={setReply} />
        <QuoteTypePicker onPick={pick} pending={accept.pending ? picked : null} />
      </DialogContent>
    </Dialog>
  );
}

/** What of the request goes on the quote, and a size that has to be typed because it can't be read. */
function CarriedOver({ request }: { readonly request: CustomerRequest }) {
  const size = intakeSizeText(customerIntake(request));
  const quantities = request.quantities.map(qty).join(", ");
  return (
    <div className="grid gap-1.5 text-sm">
      <p>
        {size === null ? "Quoted at" : `Quoted at ${size}, for`} {quantities}
        {size === null && " pieces"}. Check both on the quote: a type sized another way keeps its
        usual size.
      </p>
      {size === null && (
        <PoWarning>
          {request.dimensions.trim() === ""
            ? "They gave no size, so the quote starts at the usual one."
            : `Their size, “${request.dimensions.trim()}”, can't be read as inches, so the quote starts at the usual one. Type theirs on it.`}
        </PoWarning>
      )}
    </div>
  );
}

function AcceptOrderDialog({ request, open, onOpenChange }: DecisionDialog) {
  const accept = useDecision(
    acceptOrderRequestAtom,
    (decided) => decided.orderNo,
    "Couldn't enter the order",
  );
  const navigate = useNavigate();
  const id = useId();
  const [quantity, setQuantity] = useState(String(request.quantities[0] ?? ""));
  const [dueOn, setDueOn] = useState(request.wantedOn ?? "");
  const [customerPo, setCustomerPo] = useState(request.customerPo);
  const { canCall } = useAccess();
  const account = useAtomValue(
    queryIf(open && canCall("getCustomer"), () =>
      customerAtom(request.customerCode as CustomerCode),
    ),
  );
  const customer = AsyncResult.isSuccess(account) ? account.value : null;
  const [reply, setReply] = useState("");
  const qtyValue = Number(quantity);
  const valid = Number.isInteger(qtyValue) && qtyValue > 0 && isDay(dueOn);
  const submit = async () => {
    if (!valid) return;
    const orderNo = await accept.run({
      id: request.id,
      quantity: qtyValue,
      dueOn: dueOn as IsoDate,
      customerPo: customerPo.trim(),
      ...replyOf(reply),
    });
    if (orderNo === null) return;
    toast.success(`Order ${orderNo} entered`);
    onOpenChange(false);
    await navigate({ to: "/orders/$orderNo", params: { orderNo: String(orderNo) } });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <KeepOpen while={accept.pending} />
        <DialogHead title={<>Create an order from request {request.id}</>}>
          Enters a sales order for {request.customerName}: item {request.specNo} at its price on
          file, with a job, as order entry does. Accounts on stop, unapproved items and lines below
          the minimum order value are refused as usual.
        </DialogHead>
        <form className="grid gap-4" onSubmit={submits(() => !accept.pending && submit())}>
          <div className="grid gap-4 sm:grid-cols-2">
            <LabelledInput
              tight
              id={`${id}-qty`}
              label="Quantity"
              reads="quantity"
              inputMode="numeric"
              value={quantity}
              onValue={setQuantity}
            />
            <LabelledInput
              tight
              id={`${id}-due`}
              label="Due"
              type="date"
              value={dueOn}
              onValue={setDueOn}
            />
          </div>
          <PastDueWarning dueOn={dueOn} />
          <ClosedDayHint dueOn={dueOn} />
          <LabelledInput
            tight
            id={`${id}-po`}
            label="Customer PO"
            value={customerPo}
            maxLength={30}
            onValue={setCustomerPo}
          >
            <RequiredPoWarning customer={customer} customerPo={customerPo} />
            <DuplicatePoWarning customerCode={request.customerCode} customerPo={customerPo} />
          </LabelledInput>
          <ReplyField value={reply} onChange={setReply} />
          <DialogButtons
            onCancel={() => onOpenChange(false)}
            locked={accept.pending}
            save={accept.pending ? "Entering…" : "Enter order"}
            disabled={accept.pending || !valid}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({ request, open, onOpenChange }: DecisionDialog) {
  const decline = useDecision(
    declineCustomerRequestAtom,
    (decided) => decided.id,
    "Couldn't decline the request",
  );
  const [reply, setReply] = useState("");
  const submit = async () => {
    if ((await decline.run({ id: request.id, reply: reply.trim() })) === null) return;
    toast.success("Request declined");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title={<>Decline request {request.id}?</>}>
          The customer sees it declined on their status page, with your reply. RL One sends no
          email, so call or write to them if they need to know sooner.
        </DialogHead>
        <ReplyField value={reply} onChange={setReply} required />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          locked={decline.pending}
          cancel="Keep it"
          save={decline.pending ? "Declining…" : "Decline request"}
          destructive
          disabled={decline.pending || reply.trim() === ""}
          onSave={submit}
        />
      </DialogContent>
    </Dialog>
  );
}
