import { useAtomValue } from "@effect/atom-react";
import type { PriceIncreaseLetter } from "@rl-one/domain";
import {
  ClientOnly,
  createFileRoute,
  Link,
  useNavigate,
  useRouteContext,
} from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { usePdfViewer } from "@/components/pdf/kit/pdf-frame";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import {
  EmailLettersButton,
  LetterEmails,
  useLettersPdf,
} from "@/components/quotes/increases/email-letters";
import { letterText } from "@/components/quotes/increases/letter-wording";
import { Button } from "@/components/ui/button";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";
import { priceIncreaseLettersQuery } from "@/rpc/price-increases";

interface LettersSearch {
  readonly customer?: string;
}

const ALL = "__all__";

/**
 * One letter per customer whose prices change (go-live questionnaire Q7), as one PDF made in the
 * browser.
 */
export const Route = createFileRoute("/_staff/price-increases/$id_/letters")({
  validateSearch: onlyParams(
    (search: Record<string, unknown>): LettersSearch =>
      typeof search.customer === "string" && search.customer !== ""
        ? { customer: search.customer }
        : {},
  ),
  component: LettersPage,
});

const TITLE = "Price increase letters";

function LettersPage() {
  const { id } = Route.useParams();
  const no = recordNo(id);
  const back = (
    <Link
      to="/price-increases/$id"
      params={{ id }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Price increase
    </Link>
  );
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title={TITLE} back={back}>
        <PrintNotice title="Can't print" reasons={[`"${id}" is not a price increase.`]} />
      </PrintShell>
    );
  }
  const loading = (
    <PrintShell title={TITLE} back={back}>
      <DocumentSkeleton />
    </PrintShell>
  );
  return (
    <ClientOnly fallback={loading}>
      <Letters id={no} back={back} loading={loading} />
    </ClientOnly>
  );
}

function Letters({
  id,
  back,
  loading,
}: {
  readonly id: number;
  readonly back: ReactNode;
  readonly loading: ReactNode;
}) {
  const { customer } = Route.useSearch();
  const { user } = useRouteContext({ from: "/_staff" });
  const result = useAtomValue(priceIncreaseLettersQuery(id));
  if (AsyncResult.isInitial(result)) return loading;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={TITLE} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={["The price increase was not found, or couldn't be loaded."]}
        />
      </PrintShell>
    );
  }
  return <LettersPdf all={result.value} customer={customer} signedBy={user.name} back={back} />;
}

function LettersPdf({
  all,
  customer,
  signedBy,
  back,
}: {
  readonly all: ReadonlyArray<PriceIncreaseLetter>;
  readonly customer: string | undefined;
  readonly signedBy: string;
  readonly back: ReactNode;
}) {
  const navigate = useNavigate({ from: Route.fullPath });
  const shown = useMemo(
    () => (customer === undefined ? all : all.filter((l) => l.customerCode === customer)),
    [all, customer],
  );
  const { pdf } = useLettersPdf(shown, signedBy);
  const first = all[0];
  const title = first ? `${first.increaseName}: letters` : TITLE;
  const one = shown.length === 1 ? shown[0] : undefined;
  const fileName = one ? `${one.increaseName}: ${one.customerName}` : title;
  const view = usePdfViewer(pdf, {
    fileName,
    title: "Price increase letters PDF",
    printLabel: shown.length > 1 ? `Print ${shown.length} letters` : "Print",
  });
  return (
    <PrintShell
      title={title}
      fileName={fileName}
      back={back}
      actions={
        <>
          {all.length > 0 && (
            <Choice
              value={customer ?? ALL}
              onChange={(v) =>
                navigate({ search: v === ALL ? {} : { customer: v }, replace: true })
              }
              options={[
                [ALL, <>Every customer ({all.length})</>],
                ...all.map((l) => [l.customerCode, l.customerName] as const),
              ]}
              className="w-64"
              aria-label="Customer"
            />
          )}
          {one && <CopyLetterButton letter={one} signedBy={signedBy} />}
          <EmailLettersButton letters={shown} />
          {shown.length > 0 && view.download}
          {shown.length > 0 && view.print}
        </>
      }
    >
      {one && <LetterEmails letter={one} />}
      {shown.length === 0 ? (
        <PrintNotice
          title="No letters"
          reasons={["The increase covers no customer whose prices change."]}
        />
      ) : (
        view.frame
      )}
    </PrintShell>
  );
}

function CopyLetterButton({
  letter,
  signedBy,
}: {
  readonly letter: PriceIncreaseLetter;
  readonly signedBy: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(letterText(letter, signedBy));
          setCopied(true);
          toast.success("Letter copied");
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Couldn't copy", { description: "The browser blocked the clipboard." });
        }
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      Copy text
    </Button>
  );
}
