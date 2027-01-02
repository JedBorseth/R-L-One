import { useAtomSet } from "@effect/atom-react";
import type { QuoteRequest, QuoteTypeId } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ArrowLeftIcon, LockIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { QueryView } from "@/components/query-view";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { QField } from "@/components/quotes/fields";
import { QuoteTypePicker } from "@/components/quotes/type-picker";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { describeExit } from "@/lib/errors";
import { useLongForm } from "@/lib/long-form";
import { onlyParams } from "@/lib/search-params";
import { whoCan } from "@/lib/who-can";
import { quoteRequestAtom, quoteRequestsKey } from "@/rpc/quote-requests";
import { createQuoteMutation, quotesKey } from "@/rpc/quotes";

interface NewQuoteSearch {
  /** Preselects the customer. */
  readonly customer?: string;
  /** The quote request it answers: it brings its customer, title, details and files. */
  readonly request?: number;
}

export const Route = createFileRoute("/_staff/quotes/new")({
  validateSearch: onlyParams(
    (search: Record<string, unknown>): NewQuoteSearch => ({
      ...(typeof search.customer === "string" && /^[A-Z0-9]{1,10}$/.test(search.customer)
        ? { customer: search.customer }
        : {}),
      ...(Number.isInteger(Number(search.request)) && Number(search.request) > 0
        ? { request: Number(search.request) }
        : {}),
    }),
  ),
  component: NewQuotePage,
});

function NewQuotePage() {
  return (
    <Page>
      <PageHeader
        eyebrow={
          <Link
            to="/quotes"
            className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            All quotes
          </Link>
        }
        title="New quote"
        description="Pick the type of quote. It opens priced from a worked example: change the inputs and the prices follow as you type."
      />
      <ClientOnly fallback={<NewQuoteSkeleton />}>
        <NewQuoteGate />
      </ClientOnly>
    </Page>
  );
}

/** Staff who can't create quotes are told so instead of getting a form that fails. */
function NewQuoteGate() {
  const { request } = Route.useSearch();
  const { canCall } = useAccess();
  if (canCall("createQuote")) {
    if (request === undefined || !canCall("getQuoteRequest")) return <NewQuoteForm />;
    return (
      <QueryView atom={quoteRequestAtom(request)} loading={<NewQuoteSkeleton />}>
        {(found) => <NewQuoteForm key={found.requestNo} request={found} />}
      </QueryView>
    );
  }
  return (
    <Panel>
      <EmptyMessage
        icon={LockIcon}
        title="You can't create quotes"
        description={`Your role can look at quotes but not start them. ${whoCan("estimating.edit")} can.`}
      />
    </Panel>
  );
}

function NewQuoteForm({ request }: { readonly request?: QuoteRequest }) {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const create = useAtomSet(createQuoteMutation, { mode: "promiseExit" });
  const [customerCode, setCustomerCode] = useState<string | null>(
    request?.customerCode ?? search.customer ?? null,
  );
  const [title, setTitle] = useState(request?.title ?? "");
  const [yourRef, setYourRef] = useState("");
  const [pending, setPending] = useState<QuoteTypeId | null>(null);
  const pendingRef = useRef(false);
  const longForm = useLongForm<HTMLDivElement>(pending !== null, { starts: true });
  /** Set while this screen opens the quote it has made, which loses nothing. */
  const leaving = useRef(false);
  const ids = { customer: useId(), title: useId(), yourRef: useId() };

  const pick = async (quoteType: QuoteTypeId) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(quoteType);
    const exit = await create({
      payload: {
        quoteType,
        ...(request ? { requestNo: request.requestNo } : {}),
        // From a request, say when the customer was taken off: nothing said takes the request's.
        ...(customerCode || request ? { customerCode } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(yourRef.trim() ? { yourRef: yourRef.trim() } : {}),
      },
      reactivityKeys: [quotesKey, quoteRequestsKey],
    });
    if (Exit.isSuccess(exit)) {
      leaving.current = true;
      await navigate({
        to: "/quotes/$quoteNo",
        params: { quoteNo: String(exit.value.quoteNo) },
        replace: true,
      });
      return;
    }
    pendingRef.current = false;
    setPending(null);
    toast.error("Couldn't start the quote", { description: describeExit(exit) });
  };

  return (
    <div {...longForm} className="contents">
      <Panel
        title="For"
        description={
          request
            ? `Answers quote request ${request.requestNo} from ${request.company}. Its details go into the internal notes, and its files onto the quote.`
            : "All optional: you can fill them in on the quote."
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,2fr)]">
          <QField label="Customer" htmlFor={ids.customer}>
            <CustomerPicker
              id={ids.customer}
              value={customerCode}
              onChange={setCustomerCode}
              disabled={pending !== null}
            />
          </QField>
          <QField label="Title: what is it?" htmlFor={ids.title}>
            <Input
              id={ids.title}
              value={title}
              disabled={pending !== null}
              placeholder="e.g. Shipper for 12 × 750 ml"
              onChange={(e) => setTitle(e.target.value)}
              className="h-9"
            />
          </QField>
          <QField label={CUSTOMER_REF_LABEL} htmlFor={ids.yourRef} hint={CUSTOMER_REF_HINT}>
            <Input
              id={ids.yourRef}
              value={yourRef}
              disabled={pending !== null}
              placeholder="e.g. BOX32"
              onChange={(e) => setYourRef(e.target.value)}
              className="h-9"
            />
          </QField>
        </div>
      </Panel>
      <QuoteTypePicker onPick={pick} pending={pending} />
      <LeaveGuard
        shouldBlock={() =>
          !leaving.current &&
          (title.trim() !== (request?.title ?? "").trim() ||
            yourRef.trim() !== "" ||
            customerCode !== (request?.customerCode ?? search.customer ?? null))
        }
        description="This quote has not been started. Leaving now throws away what you have typed."
      />
    </div>
  );
}

function NewQuoteSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-28 w-full rounded-xl" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {["a", "b", "c", "d", "e", "f"].map((k) => (
          <Skeleton key={k} className="h-20 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
