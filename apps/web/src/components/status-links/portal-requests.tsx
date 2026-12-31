import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PortalItem, PortalRequestView } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { date, formatDate, formatInteger, qty, todayIso } from "@/lib/format";
import { MAX_ASKED_QUANTITY, parseQuantityList, parseWholeQuantity } from "@/lib/quantity";
import { cn } from "@/lib/utils";
import {
  portalKey,
  portalRequestsQuery,
  requestOrderAtom,
  requestQuoteAtom,
} from "@/rpc/customer-page";

/**
 * The customer's requests on their status page (OrderlineBOX PCKt022/PCKt023): ask for a quote,
 * or to repeat an item they have ordered before, and see what became of each request. Shown only
 * on a customer's link that staff opened to requests. Nothing is raised by itself: staff accept
 * or decline each, and the answer shows here.
 */
export function PortalRequests({ token }: { readonly token: string }) {
  const result = useAtomValue(portalRequestsQuery(token));
  const [form, setForm] = useState<"quote" | "order" | null>(null);
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-24 w-full rounded-xl" />)
    .onFailure(() => null)
    .onSuccess((view) => (
      <section className="bg-card shadow-card rounded-xl" aria-label="Requests">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">Requests</h2>
            <p className="text-muted-foreground text-sm">
              Ask us for a quote or to make an item again. We'll answer here.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={form === "quote" ? "default" : "outline"}
              onClick={() => setForm(form === "quote" ? null : "quote")}
            >
              Ask for a quote
            </Button>
            {view.items.length > 0 && (
              <Button
                size="sm"
                variant={form === "order" ? "default" : "outline"}
                onClick={() => setForm(form === "order" ? null : "order")}
              >
                Order again
              </Button>
            )}
          </div>
        </div>
        {form === "quote" && <QuoteForm token={token} onDone={() => setForm(null)} />}
        {form === "order" && (
          <OrderForm token={token} items={view.items} onDone={() => setForm(null)} />
        )}
        {view.requests.length === 0 ? (
          <p className="text-muted-foreground px-5 py-4 text-sm">No requests yet.</p>
        ) : (
          <ul className="divide-y" aria-label="Your requests">
            {view.requests.map((r) => (
              <RequestRow key={r.id} request={r} />
            ))}
          </ul>
        )}
      </section>
    ))
    .render();
}

const statusText: Record<PortalRequestView["status"], string> = {
  new: "Waiting for us",
  accepted: "Accepted",
  declined: "Declined",
};

const statusClass: Record<PortalRequestView["status"], string> = {
  new: "bg-warning-soft text-warning-ink",
  accepted: "bg-success-soft text-success-ink",
  declined: "bg-muted text-muted-foreground",
};

function RequestRow({ request: r }: { readonly request: PortalRequestView }) {
  return (
    <li className="space-y-1 px-5 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {r.kind === "quote" ? "Quote" : "Order"}: {r.summary}
        </span>
        <span
          className={cn(
            "inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium",
            statusClass[r.status],
          )}
        >
          {statusText[r.status]}
        </span>
      </div>
      <p className="text-muted-foreground text-xs tabular">
        Sent {formatDate(r.createdAt)} · {r.quantities.map(qty).join(" / ")}
        {r.customerPo && ` · PO ${r.customerPo}`}
        {r.wantedOn && ` · wanted by ${date(r.wantedOn)}`}
        {r.quoteNo !== null && ` · our quote ${r.quoteNo}`}
        {r.orderNo !== null && ` · our order ${r.orderNo}`}
      </p>
      {r.reply && <p className="text-sm">“{r.reply}”</p>}
    </li>
  );
}

/** The message to show for a failed send. */
const failure = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return null;
  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
    | { _tag?: string; message?: string }
    | undefined;
  if (error?._tag === "ValidationFailed" && error.message) return error.message;
  if (error?._tag === "StatusLinkInvalid") return "This link is no longer valid.";
  return "We couldn't send it. Please check the form and try again.";
};

/** Contact fields every request carries. */
function useContact() {
  const [contactName, setName] = useState("");
  const [contactEmail, setEmail] = useState("");
  const [contactPhone, setPhone] = useState("");
  const payload = {
    contactName: contactName.trim(),
    ...(contactEmail.trim() ? { contactEmail: contactEmail.trim() } : {}),
    ...(contactPhone.trim() ? { contactPhone: contactPhone.trim() } : {}),
  };
  const fields = (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Your name">
        {(id) => (
          <Input
            id={id}
            value={contactName}
            maxLength={60}
            required
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label="Email (optional)">
        {(id) => (
          <Input
            id={id}
            type="email"
            value={contactEmail}
            maxLength={100}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
      </Field>
      <Field label="Phone (optional)">
        {(id) => (
          <Input
            id={id}
            value={contactPhone}
            maxLength={35}
            onChange={(e) => setPhone(e.target.value)}
          />
        )}
      </Field>
    </div>
  );
  return { payload, fields, ready: contactName.trim() !== "" };
}

function Field({
  label,
  children,
  className,
}: {
  readonly label: string;
  readonly children: (id: string) => ReactNode;
  readonly className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

function FormShell({
  onSubmit,
  error,
  pending,
  ready,
  submitLabel,
  onCancel,
  children,
  label,
}: {
  readonly onSubmit: () => void;
  readonly error: string | null;
  readonly pending: boolean;
  readonly ready: boolean;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly children: ReactNode;
  readonly label: string;
}) {
  return (
    <form
      aria-label={label}
      noValidate
      className="grid gap-4 border-b px-5 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && ready) onSubmit();
      }}
    >
      {children}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending || !ready}>
          {pending ? "Sending…" : submitLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What the form will ask for, so a figure read another way than it was meant is seen. */
function ReadAs({ text, values }: { text: string; values: ReadonlyArray<number> | null }) {
  // Said only when it is written differently from what was typed.
  if (values === null || values.map(String).join(", ") === text.trim()) return null;
  const words = values.map(formatInteger);
  const last = words.pop();
  return (
    <p className="text-muted-foreground text-xs" data-testid="read-as">
      We read this as {words.length > 0 ? `${words.join(", ")} and ${last}` : last}.
    </p>
  );
}

function QuoteForm({ token, onDone }: { readonly token: string; readonly onDone: () => void }) {
  const send = useAtomSet(requestQuoteAtom, { mode: "promiseExit" });
  const contact = useContact();
  const [description, setDescription] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [style, setStyle] = useState("");
  const [boardGrade, setBoardGrade] = useState("");
  const [colours, setColours] = useState("");
  const [closure, setClosure] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [quantities, setQuantities] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = parseQuantityList(quantities);
  const parsed =
    read !== null && read.length <= 6 && read.every((q) => q <= MAX_ASKED_QUANTITY) ? read : null;
  const ready = contact.ready && description.trim() !== "" && parsed !== null;
  const optional = (value: string) => (value.trim() ? value.trim() : undefined);

  const submit = async () => {
    if (parsed === null) return;
    setPending(true);
    setError(null);
    const fields = {
      style: optional(style),
      boardGrade: optional(boardGrade),
      dimensions: optional(dimensions),
      colours: optional(colours),
      closure: optional(closure),
      customerRef: optional(customerRef),
      notes: optional(notes),
    };
    const exit = await send({
      payload: {
        token,
        ...contact.payload,
        description: description.trim(),
        quantities: parsed,
        ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
      },
      reactivityKeys: [portalKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) return onDone();
    setError(failure(exit));
  };

  return (
    <FormShell
      label="Ask for a quote"
      onSubmit={submit}
      error={error}
      pending={pending}
      ready={ready}
      submitLabel="Send quote request"
      onCancel={onDone}
    >
      {contact.fields}
      <Field label="What is it?">
        {(id) => (
          <Input
            id={id}
            value={description}
            maxLength={200}
            placeholder="e.g. Shipper for 12 bottles"
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Quantities">
          {(id) => (
            <Input
              id={id}
              value={quantities}
              placeholder="e.g. 500, 1000, 2500"
              onChange={(e) => setQuantities(e.target.value)}
            />
          )}
        </Field>
        <Field label="Size (optional)">
          {(id) => (
            <Input
              id={id}
              value={dimensions}
              maxLength={40}
              placeholder="L x W x D"
              onChange={(e) => setDimensions(e.target.value)}
            />
          )}
        </Field>
        <Field label="Your reference (optional)">
          {(id) => (
            <Input
              id={id}
              value={customerRef}
              maxLength={30}
              onChange={(e) => setCustomerRef(e.target.value)}
            />
          )}
        </Field>
        <Field label="Style (optional)">
          {(id) => (
            <Input
              id={id}
              value={style}
              maxLength={40}
              placeholder="e.g. regular slotted"
              onChange={(e) => setStyle(e.target.value)}
            />
          )}
        </Field>
        <Field label="Board (optional)">
          {(id) => (
            <Input
              id={id}
              value={boardGrade}
              maxLength={40}
              onChange={(e) => setBoardGrade(e.target.value)}
            />
          )}
        </Field>
        <Field label="Print colours (optional)">
          {(id) => (
            <Input
              id={id}
              value={colours}
              maxLength={60}
              onChange={(e) => setColours(e.target.value)}
            />
          )}
        </Field>
        <Field label="Closure (optional)">
          {(id) => (
            <Input
              id={id}
              value={closure}
              maxLength={40}
              placeholder="e.g. glued, taped"
              onChange={(e) => setClosure(e.target.value)}
            />
          )}
        </Field>
      </div>
      {quantities.trim() !== "" && parsed === null && (
        <p className="text-destructive text-xs">
          Give up to six whole quantities, like 500, 1000, 2500.
        </p>
      )}
      <ReadAs text={quantities} values={parsed} />
      <Field label="Anything else (optional)">
        {(id) => (
          <Textarea
            id={id}
            value={notes}
            maxLength={2000}
            rows={3}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
    </FormShell>
  );
}

function OrderForm({
  token,
  items,
  onDone,
}: {
  readonly token: string;
  readonly items: ReadonlyArray<PortalItem>;
  readonly onDone: () => void;
}) {
  const send = useAtomSet(requestOrderAtom, { mode: "promiseExit" });
  const contact = useContact();
  const [specNo, setSpecNo] = useState(items[0]?.specNo ?? "");
  const [quantity, setQuantity] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [wantedOn, setWantedOn] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = todayIso();
  const read = parseWholeQuantity(quantity);
  const qtyValue = read !== null && read <= MAX_ASKED_QUANTITY ? read : null;
  const ready =
    contact.ready &&
    specNo !== "" &&
    qtyValue !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(wantedOn) &&
    wantedOn >= today;

  const submit = async () => {
    if (qtyValue === null) return;
    setPending(true);
    setError(null);
    const exit = await send({
      payload: {
        token,
        ...contact.payload,
        specNo,
        quantity: qtyValue,
        wantedOn: wantedOn as IsoDate,
        ...(customerPo.trim() ? { customerPo: customerPo.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: [portalKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) return onDone();
    setError(failure(exit));
  };

  return (
    <FormShell
      label="Order again"
      onSubmit={submit}
      error={error}
      pending={pending}
      ready={ready}
      submitLabel="Send order request"
      onCancel={onDone}
    >
      {contact.fields}
      <Field label="Item">
        {(id) => (
          <Select value={specNo} onValueChange={setSpecNo}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.specNo} value={item.specNo}>
                  {item.specNo} · {item.description || "Item"}
                  {item.customerRef && ` (${item.customerRef})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Quantity">
          {(id) => (
            <Input
              reads="quantity"
              id={id}
              inputMode="numeric"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          )}
        </Field>
        <Field label="Wanted by">
          {(id) => (
            <Input
              id={id}
              type="date"
              min={today}
              value={wantedOn}
              onChange={(e) => setWantedOn(e.target.value)}
            />
          )}
        </Field>
        <Field label="Your PO (optional)">
          {(id) => (
            <Input
              id={id}
              value={customerPo}
              maxLength={30}
              onChange={(e) => setCustomerPo(e.target.value)}
            />
          )}
        </Field>
      </div>
      {quantity.trim() !== "" && qtyValue === null && (
        <p className="text-destructive text-xs">Give a whole quantity, like 2500.</p>
      )}
      <ReadAs text={quantity} values={qtyValue === null ? null : [qtyValue]} />
      <Field label="Anything else (optional)">
        {(id) => (
          <Textarea
            id={id}
            value={notes}
            maxLength={2000}
            rows={3}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
      <p className="text-muted-foreground text-xs">
        This is a request: we confirm the price and date before we make it.
      </p>
    </FormShell>
  );
}
