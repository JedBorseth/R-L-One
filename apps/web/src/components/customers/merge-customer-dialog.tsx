import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Customer,
  type CustomerCode,
  type CustomerMergePreview,
  MergeCustomersInput,
} from "@rl-one/domain";
import type { customerMergeRecords } from "@rl-one/domain/literals";
import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Loader2Icon, MergeIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { recodeCustomerRecents } from "@/components/app/recent-records";
import { useWarnOfOldAddress } from "@/components/purchasing/sent-to-old-address";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { FormAlert } from "@/components/stock/form-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { formatInteger } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import {
  customerKeys,
  customerMergePreviewAtom,
  customersListKey,
  mergeCustomersMutation,
} from "@/rpc/customers";

import { describeCustomerError, failureOf } from "./customer-meta";

/** What each kind of record is called, one and many. */
const recordNames: Readonly<
  Record<(typeof customerMergeRecords)[number], readonly [one: string, many: string]>
> = {
  orders: ["order", "orders"],
  quotes: ["quote", "quotes"],
  quoteRequests: ["quote request", "quote requests"],
  designRequests: ["design request", "design requests"],
  items: ["item", "items"],
  bols: ["BOL", "BOLs"],
  invoices: ["invoice or credit note", "invoices and credit notes"],
  complaints: ["complaint", "complaints"],
  contacts: ["contact", "contacts"],
  addresses: ["delivery address", "delivery addresses"],
  tasks: ["CRM task", "CRM tasks"],
  contactLog: ["contact log entry", "contact log entries"],
  files: ["file", "files"],
  statusLinks: ["status link", "status links"],
};

const decodeMerge = Schema.decodeUnknownSync(MergeCustomersInput);

/**
 * "Merge into…" on a customer entered twice: everything on this account moves to the one that
 * stays. This one is kept, inactive, pointing at it (docs/departures.md, "Duplicate customers
 * are merged").
 */
export function MergeCustomerDialog({ customer }: { readonly customer: Customer }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-8">
          <MergeIcon />
          Merge into…
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Merge {customer.name} ({customer.code}) into another customer
          </DialogTitle>
          <DialogDescription>
            For a customer entered twice. Its orders, quotes, items, invoices, contacts, addresses
            and CRM records move to the customer you pick, with their history. {customer.code} stays
            on file, inactive. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <MergeFields
            customer={customer}
            pending={pending}
            setPending={setPending}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MergeFields({
  customer,
  pending,
  setPending,
  onDone,
}: {
  readonly customer: Customer;
  readonly pending: boolean;
  readonly setPending: (pending: boolean) => void;
  readonly onDone: () => void;
}) {
  const id = useId();
  const [intoCode, setIntoCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picked = intoCode !== null && intoCode !== customer.code;
  const preview = useAtomValue(
    queryIf(picked, () =>
      customerMergePreviewAtom(decodeMerge({ code: customer.code, intoCode: intoCode ?? "" })),
    ),
  );
  // Nothing merges before what would move has been shown, or when the two can't be merged.
  const ready =
    picked &&
    AsyncResult.isSuccess(preview) &&
    preview.value !== null &&
    preview.value.refusals.length === 0;
  const merge = useAtomSet(mergeCustomersMutation, { mode: "promiseExit" });
  const warnOfOldAddress = useWarnOfOldAddress();
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_staff" });

  const submit = async () => {
    if (intoCode === null) return;
    setError(null);
    setPending(true);
    const exit = await merge({
      payload: decodeMerge({ code: customer.code, intoCode }),
      reactivityKeys: [customersListKey, ...Object.values(customerKeys(intoCode))],
    });
    setPending(false);
    if (exit._tag === "Success") {
      recodeCustomerRecents(user.id, customer.code, exit.value.code);
      toast.success(`${customer.code} is merged into ${exit.value.code}`);
      // An address with no name of its own goes by its account's.
      await warnOfOldAddress({ customerCode: exit.value.code });
      onDone();
      await navigate({ to: "/customers/$code", params: { code: exit.value.code } });
      return;
    }
    setError(describeCustomerError(failureOf(exit)));
  };

  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Customer that stays</Label>
        <CustomerPicker
          id={id}
          value={intoCode}
          onChange={(code) => {
            setError(null);
            setIntoCode(code);
          }}
          disabled={pending}
          allowNone={false}
          buyersOnly
          placeholder="Choose a customer"
        />
      </div>
      {intoCode === customer.code ? (
        <FormAlert message={`Pick another customer: this is ${customer.code}.`} />
      ) : (
        picked && <MergePreview into={intoCode} preview={preview} />
      )}
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={pending || !ready} onClick={submit}>
          {pending && <Loader2Icon className="animate-spin" />}
          Merge customers
        </Button>
      </DialogFooter>
    </div>
  );
}

function MergePreview({
  into,
  preview,
}: {
  readonly into: string;
  readonly preview: AsyncResult.AsyncResult<CustomerMergePreview | null, unknown>;
}) {
  return AsyncResult.builder(preview)
    .onInitial(() => (
      <p role="status" className="text-muted-foreground text-sm">
        Checking what would move…
      </p>
    ))
    .onFailure((cause) => <FormAlert message={describeCustomerError(Cause.squash(cause))} />)
    .onSuccess((found) => {
      if (found === null) return null;
      if (found.refusals.length > 0) {
        return (
          <div className="grid gap-2">
            {found.refusals.map((why) => (
              <FormAlert key={why} message={`${why}.`} />
            ))}
          </div>
        );
      }
      return (
        <section aria-label="What moves" className="bg-muted/50 space-y-2 rounded-lg p-3 text-sm">
          {found.moves.length === 0 ? (
            <p>
              Nothing is on this account to move. It is closed and points at {found.intoName} (
              {into}).
            </p>
          ) : (
            <>
              <p>
                Moves to {found.intoName} ({into}):
              </p>
              <ul className="grid list-disc gap-x-6 pl-5 sm:grid-cols-2">
                {found.moves.map(({ what, count }) => (
                  <li key={what}>
                    {formatInteger(count)} {recordNames[what][count === 1 ? 0 : 1]}
                  </li>
                ))}
              </ul>
            </>
          )}
          {found.pricesKept > 0 && (
            <p className="text-muted-foreground">
              {found.pricesKept === 1
                ? "1 price stays behind, because "
                : `${formatInteger(found.pricesKept)} prices stay behind, because `}
              {into} has its own price for the same item.
            </p>
          )}
          <p className="text-muted-foreground">
            {into} keeps its own name, address, terms and credit.
          </p>
        </section>
      );
    })
    .render();
}

/** Under the heading: where a merged account's records went, or which accounts came into this. */
export function MergedNotice({ customer }: { readonly customer: Customer }) {
  if (customer.mergedInto !== null) {
    return (
      <p role="note" className="bg-info-soft text-info-ink rounded-lg px-3 py-2.5 text-sm">
        This customer was entered twice. It was merged into{" "}
        <AccountLink code={customer.mergedInto} />, which has its records.
      </p>
    );
  }
  if (customer.mergedFrom.length === 0) return null;
  return (
    <p className="text-muted-foreground text-[13px]">
      Merged from{" "}
      {customer.mergedFrom.map((code, i) => (
        <span key={code}>
          {i > 0 && ", "}
          <AccountLink code={code} />
        </span>
      ))}
    </p>
  );
}

const AccountLink = ({ code }: { readonly code: CustomerCode }) => (
  <Link
    to="/customers/$code"
    params={{ code }}
    className="font-mono font-medium underline underline-offset-2"
  >
    {code}
  </Link>
);
