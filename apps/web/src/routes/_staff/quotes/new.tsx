import { useAtomSet } from "@effect/atom-react";
import type { QuoteTypeId } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ArrowLeftIcon, LockIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { QField } from "@/components/quotes/fields";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { QuoteTypePicker } from "@/components/quotes/type-picker";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { describeExit } from "@/lib/errors";
import { createQuoteMutation, quotesKey } from "@/rpc/quotes";

interface NewQuoteSearch {
  /** Preselects the customer. */
  readonly customer?: string;
}

export const Route = createFileRoute("/_staff/quotes/new")({
  validateSearch: (search: Record<string, unknown>): NewQuoteSearch =>
    typeof search.customer === "string" && /^[A-Z0-9]{1,10}$/.test(search.customer)
      ? { customer: search.customer }
      : {},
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
  if (useAccess().canCall("createQuote")) return <NewQuoteForm />;
  return (
    <Panel>
      <EmptyMessage
        icon={LockIcon}
        title="You can't create quotes"
        description="Your role can look at quotes but not start them. Ask an admin if you need to."
      />
    </Panel>
  );
}

function NewQuoteForm() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const create = useAtomSet(createQuoteMutation, { mode: "promiseExit" });
  const [customerCode, setCustomerCode] = useState<string | null>(search.customer ?? null);
  const [title, setTitle] = useState("");
  const [yourRef, setYourRef] = useState("");
  const [pending, setPending] = useState<QuoteTypeId | null>(null);
  const pendingRef = useRef(false);
  const ids = { customer: useId(), title: useId(), yourRef: useId() };

  const pick = async (quoteType: QuoteTypeId) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(quoteType);
    const exit = await create({
      payload: {
        quoteType,
        ...(customerCode ? { customerCode } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(yourRef.trim() ? { yourRef: yourRef.trim() } : {}),
      },
      reactivityKeys: [quotesKey],
    });
    if (Exit.isSuccess(exit)) {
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
    <>
      <Panel title="For" description="All optional: you can fill them in on the quote.">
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
    </>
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
