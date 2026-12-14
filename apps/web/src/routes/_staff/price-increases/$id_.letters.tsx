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
import { useState } from "react";
import { toast } from "sonner";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { IncreaseLetterDocument, letterText } from "@/components/quotes/increases/increase-letter";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { priceIncreaseLettersQuery } from "@/rpc/price-increases";

interface LettersSearch {
  /** One customer's letter; all of them when absent. */
  readonly customer?: string;
}

const ALL = "__all__";

/**
 * The letters for a customer price increase, one per customer whose prices change, each on
 * its own page with their prices before and after (go-live questionnaire Q7). Print them all,
 * or pick one customer to print or copy into an email.
 */
export const Route = createFileRoute("/_staff/price-increases/$id_/letters")({
  validateSearch: (search: Record<string, unknown>): LettersSearch =>
    typeof search.customer === "string" && search.customer !== ""
      ? { customer: search.customer }
      : {},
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
  const no = Number(id);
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
  const navigate = useNavigate({ from: Route.fullPath });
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
  const all = result.value;
  const shown = customer === undefined ? all : all.filter((l) => l.customerCode === customer);
  const title = all[0] ? `${all[0].increaseName}: letters` : "Price increase letters";
  return (
    <PrintShell
      title={title}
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
          {shown.length === 1 && <CopyLetterButton letter={shown[0]!} signedBy={user.name} />}
          <PrintButton
            disabled={shown.length === 0}
            label={shown.length > 1 ? `Print ${shown.length} letters` : "Print"}
          />
        </>
      }
    >
      {shown.length === 0 ? (
        <PrintNotice
          title="No letters"
          reasons={["The increase covers no customer whose prices change."]}
        />
      ) : (
        shown.map((letter, i) => (
          <div key={letter.customerCode} className={i < shown.length - 1 ? "print-page-break" : ""}>
            <IncreaseLetterDocument letter={letter} signedBy={user.name} />
          </div>
        ))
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
