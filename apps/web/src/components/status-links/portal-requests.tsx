import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PortalItem, PortalRequestView } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { Choice } from "@/components/choice";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
 * The customer's requests on their status page, on a link that staff opened to them: for a quote,
 * or an item again. Staff accept or decline each, and the answer shows here.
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
            {(
              [
                ["quote", "Ask for a quote"],
                ["order", "Order again"],
              ] as const
            ).map(
              ([kind, label]) =>
                (kind === "quote" || view.items.length > 0) && (
                  <Button
                    key={kind}
                    size="sm"
                    variant={form === kind ? "default" : "outline"}
                    onClick={() => setForm(form === kind ? null : kind)}
                  >
                    {label}
                  </Button>
                ),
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

const STATUS: Record<PortalRequestView["status"], readonly [text: string, className: string]> = {
  new: ["Waiting for us", "bg-warning-soft text-warning-ink"],
  accepted: ["Accepted", "bg-success-soft text-success-ink"],
  declined: ["Declined", "bg-muted text-muted-foreground"],
};

function RequestRow({ request: r }: { readonly request: PortalRequestView }) {
  const [status, statusClass] = STATUS[r.status];
  return (
    <li className="space-y-1 px-5 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {r.kind === "quote" ? "Quote" : "Order"}: {r.summary}
        </span>
        <span
          className={cn(
            "inline-flex h-[22px] items-center rounded-full px-2 text-xs font-medium",
            statusClass,
          )}
        >
          {status}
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

type BoxName =
  | "contactName"
  | "contactEmail"
  | "contactPhone"
  | "description"
  | "quantities"
  | "dimensions"
  | "customerRef"
  | "style"
  | "boardGrade"
  | "colours"
  | "closure"
  | "quantity"
  | "wantedOn"
  | "customerPo"
  | "notes";

/** What is typed into a request, and its boxes. */
function useRequest() {
  const id = useId();
  const [typed, setTyped] = useState<Partial<Record<BoxName, string>>>({});
  const box = (name: BoxName) => ({
    id: `${id}-${name}`,
    value: typed[name] ?? "",
    onChange: (e: { readonly target: { readonly value: string } }) => {
      const { value } = e.target;
      setTyped((now) => ({ ...now, [name]: value }));
    },
  });
  const field = (label: string, name: BoxName, input?: ComponentProps<typeof Input>) => (
    <Labelled tight id={`${id}-${name}`} label={label}>
      <Input {...box(name)} {...input} />
    </Labelled>
  );
  return {
    text: (name: BoxName) => typed[name] ?? "",
    /** The boxes with something in them, without the spaces round it. */
    filled: Object.fromEntries(
      Object.entries(typed).flatMap(([name, text]) => (text.trim() ? [[name, text.trim()]] : [])),
    ) as Partial<Record<BoxName, string>>,
    field,
    contact: (
      <div className="grid gap-3 sm:grid-cols-3">
        {field("Your name", "contactName", { maxLength: 60, required: true })}
        {field("Email (optional)", "contactEmail", { type: "email", maxLength: 100 })}
        {field("Phone (optional)", "contactPhone", { maxLength: 35 })}
      </div>
    ),
    notes: (
      <Labelled tight id={`${id}-notes`} label="Anything else (optional)">
        <Textarea {...box("notes")} maxLength={2000} rows={3} />
      </Labelled>
    ),
  };
}

function RequestForm<Payload>({
  label,
  action,
  atom,
  payload,
  onDone,
  children,
}: {
  readonly label: string;
  /** The button that sends it. */
  readonly action: string;
  readonly atom: Atom.AtomResultFn<
    { readonly payload: Payload; readonly reactivityKeys: ReadonlyArray<unknown> },
    unknown,
    unknown
  >;
  /** Null until it can be sent. */
  readonly payload: Payload | null;
  readonly onDone: () => void;
  readonly children: ReactNode;
}) {
  const send = useAtomSet(atom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (pending || payload === null) return;
    setPending(true);
    setError(null);
    const exit = await send({ payload, reactivityKeys: [portalKey] });
    setPending(false);
    if (Exit.isSuccess(exit)) return onDone();
    setError(failure(exit));
  };
  return (
    <form
      aria-label={label}
      noValidate
      className="grid gap-4 border-b px-5 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {children}
      <Refusal message={error} plain />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending || payload === null}>
          {pending ? "Sending…" : action}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={pending}>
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
  const { text, filled, field, contact, notes } = useRequest();
  const read = parseQuantityList(text("quantities"));
  const quantities =
    read !== null && read.length <= 6 && read.every((q) => q <= MAX_ASKED_QUANTITY) ? read : null;
  const { contactName, description } = filled;
  return (
    <RequestForm
      label="Ask for a quote"
      action="Send quote request"
      atom={requestQuoteAtom}
      payload={
        contactName && description && quantities
          ? { ...filled, token, contactName, description, quantities }
          : null
      }
      onDone={onDone}
    >
      {contact}
      {field("What is it?", "description", {
        maxLength: 200,
        placeholder: "e.g. Shipper for 12 bottles",
      })}
      <div className="grid gap-3 sm:grid-cols-3">
        {field("Quantities", "quantities", { placeholder: "e.g. 500, 1000, 2500" })}
        {field("Size (optional)", "dimensions", { maxLength: 40, placeholder: "L x W x D" })}
        {field("Your reference (optional)", "customerRef", { maxLength: 30 })}
        {field("Style (optional)", "style", { maxLength: 40, placeholder: "e.g. regular slotted" })}
        {field("Board (optional)", "boardGrade", { maxLength: 40 })}
        {field("Print colours (optional)", "colours", { maxLength: 60 })}
        {field("Closure (optional)", "closure", {
          maxLength: 40,
          placeholder: "e.g. glued, taped",
        })}
      </div>
      {filled.quantities && quantities === null && (
        <p className="text-destructive text-xs">
          Give up to six whole quantities, like 500, 1000, 2500.
        </p>
      )}
      <ReadAs text={text("quantities")} values={quantities} />
      {notes}
    </RequestForm>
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
  const { text, filled, field, contact, notes } = useRequest();
  const id = useId();
  const [specNo, setSpecNo] = useState(items[0]?.specNo ?? "");
  const today = todayIso();
  const read = parseWholeQuantity(text("quantity"));
  const quantity = read !== null && read <= MAX_ASKED_QUANTITY ? read : null;
  const { contactName } = filled;
  const wantedOn = text("wantedOn");
  const ready = specNo !== "" && /^\d{4}-\d{2}-\d{2}$/.test(wantedOn) && wantedOn >= today;
  return (
    <RequestForm
      label="Order again"
      action="Send order request"
      atom={requestOrderAtom}
      payload={
        ready && contactName && quantity !== null
          ? { ...filled, token, contactName, specNo, quantity, wantedOn: wantedOn as IsoDate }
          : null
      }
      onDone={onDone}
    >
      {contact}
      <Labelled tight id={id} label="Item">
        <Choice
          value={specNo}
          onChange={setSpecNo}
          options={items.map((item) => [
            item.specNo,
            <>
              {item.specNo} · {item.description || "Item"}
              {item.customerRef && ` (${item.customerRef})`}
            </>,
          ])}
          id={id}
          className="w-full"
        />
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-3">
        {field("Quantity", "quantity", { reads: "quantity", inputMode: "numeric" })}
        {field("Wanted by", "wantedOn", { type: "date", min: today })}
        {field("Your PO (optional)", "customerPo", { maxLength: 30 })}
      </div>
      {filled.quantity && quantity === null && (
        <p className="text-destructive text-xs">Give a whole quantity, like 2500.</p>
      )}
      <ReadAs text={text("quantity")} values={quantity === null ? null : [quantity]} />
      {notes}
      <p className="text-muted-foreground text-xs">
        This is a request: we confirm the price and date before we make it.
      </p>
    </RequestForm>
  );
}
