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
import { ArrowLeftIcon, CalculatorIcon, ShoppingCartIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Page as AppPage, PageHeader, Panel } from "@/components/app/page";
import { KeepOpen } from "@/components/confirm";
import { kindLabel, RequestStatusBadge } from "@/components/customer-requests/model";
import { DetailList } from "@/components/detail-list";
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
import { StatusBadge } from "@/components/status-badge";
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
import { Label } from "@/components/ui/label";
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
  const onStop = r.creditStatus === "on_stop";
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
        {onStop && r.status === "new" && (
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
        <AcceptQuoteDialog
          request={r}
          open={dialog === "accept"}
          onOpenChange={(open) => setDialog(open ? "accept" : null)}
        />
      ) : (
        <AcceptOrderDialog
          request={r}
          open={dialog === "accept"}
          onOpenChange={(open) => setDialog(open ? "accept" : null)}
        />
      )}
      <DeclineDialog
        request={r}
        open={dialog === "decline"}
        onOpenChange={(open) => setDialog(open ? "decline" : null)}
      />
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
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {required ? "Reply to the customer" : "Reply to the customer (optional)"}
      </Label>
      <Textarea
        id={id}
        value={value}
        maxLength={REPLY_MAX}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Shown on their status page"
      />
    </div>
  );
}

function AcceptQuoteDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request: CustomerRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const accept = useAtomSet(acceptQuoteRequestAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [reply, setReply] = useState("");
  const [pending, setPending] = useState<QuoteTypeId | null>(null);
  const pick = async (quoteType: QuoteTypeId) => {
    setPending(quoteType);
    const exit = await accept({
      payload: { id: request.id, quoteType, ...(reply.trim() ? { reply: reply.trim() } : {}) },
      reactivityKeys: decideKeys,
    });
    setPending(null);
    if (Exit.isSuccess(exit) && exit.value.quoteNo !== null) {
      toast.success(`Quote ${exit.value.quoteNo} started`);
      onOpenChange(false);
      await navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(exit.value.quoteNo) } });
      return;
    }
    toast.error("Couldn't start the quote", { description: describeExit(exit) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Create a quote from request {request.id}</DialogTitle>
          <DialogDescription>
            Pick the type of quote. It starts for {request.customerName}, titled with what they
            asked for and with the request in its internal notes; price it and send it as usual.
          </DialogDescription>
        </DialogHeader>
        <CarriedOver request={request} />
        <ReplyField value={reply} onChange={setReply} />
        <QuoteTypePicker onPick={pick} pending={pending} />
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

function AcceptOrderDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request: CustomerRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const accept = useAtomSet(acceptOrderRequestAtom, { mode: "promiseExit" });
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
  const [pending, setPending] = useState(false);
  const qtyValue = Number(quantity);
  const valid = Number.isInteger(qtyValue) && qtyValue > 0 && /^\d{4}-\d{2}-\d{2}$/.test(dueOn);
  const submit = async () => {
    if (!valid) return;
    setPending(true);
    const exit = await accept({
      payload: {
        id: request.id,
        quantity: qtyValue,
        dueOn: dueOn as IsoDate,
        customerPo: customerPo.trim(),
        ...(reply.trim() ? { reply: reply.trim() } : {}),
      },
      reactivityKeys: decideKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit) && exit.value.orderNo !== null) {
      toast.success(`Order ${exit.value.orderNo} entered`);
      onOpenChange(false);
      await navigate({ to: "/orders/$orderNo", params: { orderNo: String(exit.value.orderNo) } });
      return;
    }
    toast.error("Couldn't enter the order", { description: describeExit(exit) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <KeepOpen while={pending} />
        <DialogHeader>
          <DialogTitle>Create an order from request {request.id}</DialogTitle>
          <DialogDescription>
            Enters a sales order for {request.customerName}: item {request.specNo} at its price on
            file, with a job, as order entry does. Accounts on stop, unapproved items and lines
            below the minimum order value are refused as usual.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pending) void submit();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-qty`}>Quantity</Label>
              <Input
                reads="quantity"
                id={`${id}-qty`}
                inputMode="numeric"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-due`}>Due</Label>
              <Input
                id={`${id}-due`}
                type="date"
                value={dueOn}
                onChange={(e) => setDueOn(e.target.value)}
              />
            </div>
          </div>
          <PastDueWarning dueOn={dueOn} />
          <ClosedDayHint dueOn={dueOn} />
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-po`}>Customer PO</Label>
            <Input
              id={`${id}-po`}
              value={customerPo}
              maxLength={30}
              onChange={(e) => setCustomerPo(e.target.value)}
            />
            <RequiredPoWarning customer={customer} customerPo={customerPo} />
            <DuplicatePoWarning customerCode={request.customerCode} customerPo={customerPo} />
          </div>
          <ReplyField value={reply} onChange={setReply} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending ? "Entering…" : "Enter order"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request: CustomerRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const decline = useAtomSet(declineCustomerRequestAtom, { mode: "promiseExit" });
  const [reply, setReply] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async () => {
    setPending(true);
    const exit = await decline({
      payload: { id: request.id, reply: reply.trim() },
      reactivityKeys: decideKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Request declined");
      onOpenChange(false);
      return;
    }
    toast.error("Couldn't decline the request", { description: describeExit(exit) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Decline request {request.id}?</DialogTitle>
          <DialogDescription>
            The customer sees it declined on their status page, with your reply. RL One sends no
            email, so call or write to them if they need to know sooner.
          </DialogDescription>
        </DialogHeader>
        <ReplyField value={reply} onChange={setReply} required />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={submit} disabled={pending || reply.trim() === ""}>
            {pending ? "Declining…" : "Decline request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
