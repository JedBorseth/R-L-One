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
import { useMadePdf, usePdfViewer } from "@/components/pdf/kit/pdf-frame";
import { useLetterhead } from "@/components/pdf/use-letterhead";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { EmailLettersButton, LetterEmails } from "@/components/quotes/increases/email-letters";
import { letterText } from "@/components/quotes/increases/letter-wording";
import { makeLettersPdf } from "@/components/quotes/increases/pdf/use-letter-pdf";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { todayIso } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";
import { priceIncreaseLettersQuery } from "@/rpc/price-increases";

interface LettersSearch {
  /** One customer's letter; all of them when absent. */
  readonly customer?: string;
}

const ALL = "__all__";

/**
 * The letters for a customer price increase, one per customer whose prices change, each
 * starting a page with their prices before and after (go-live questionnaire Q7), as one PDF
 * made in the browser (components/quotes/increases/pdf/). Print, download or email them all, or
 * pick one customer to print, download, email or copy the text of.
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

function BackToIncrease({ id }: { readonly id: string }) {
  return (
    <Link
      to="/price-increases/$id"
      params={{ id }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Price increase
    </Link>
  );
}

function LettersPage() {
  const { id } = Route.useParams();
  const no = recordNo(id);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Price increase letters" back={<BackToIncrease id={id} />}>
        <PrintNotice title="Can't print" reasons={[`"${id}" is not a price increase.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title="Price increase letters" back={<BackToIncrease id={id} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <Letters id={no} />
    </ClientOnly>
  );
}

function Letters({ id }: { readonly id: number }) {
  const { customer } = Route.useSearch();
  const { user } = useRouteContext({ from: "/_staff" });
  const result = useAtomValue(priceIncreaseLettersQuery(id));
  const back = <BackToIncrease id={String(id)} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title="Price increase letters" back={back}>
        <PrintNotice
          title="Can't print"
          reasons={["The price increase was not found, or couldn't be loaded."]}
        />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title="Price increase letters" back={back}>
        <DocumentSkeleton />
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
  const company = useLetterhead();
  const input = useMemo(
    () =>
      shown.length === 0 || company === undefined
        ? null
        : { letters: shown, signedBy, printedOn: todayIso(), company },
    [shown, signedBy, company],
  );
  const pdf = useMadePdf(input, makeLettersPdf);
  const first = all[0];
  const title = first ? `${first.increaseName}: letters` : "Price increase letters";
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
            <Select
              value={customer ?? ALL}
              onValueChange={(v) =>
                navigate({ search: v === ALL ? {} : { customer: v }, replace: true })
              }
            >
              <SelectTrigger className="w-64" aria-label="Customer">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every customer ({all.length})</SelectItem>
                {all.map((l) => (
                  <SelectItem key={l.customerCode} value={l.customerCode}>
                    {l.customerName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
