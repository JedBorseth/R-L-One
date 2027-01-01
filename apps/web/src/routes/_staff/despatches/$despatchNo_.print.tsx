import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { bolsFileName, canPrintBlind, needsWeight } from "@/components/despatch/bol-copy";
import { BolsPdfView, useBolsPdfInput } from "@/components/despatch/pdf/bol-pdf-view";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { customsByDefault, customsGaps, hasCustomsPage } from "@/lib/customs";
import { planningBack, planningBackLabel } from "@/lib/planning-back";
import { recordNo } from "@/lib/record-no";
import { searchParams, string } from "@/lib/search-params";
import { despatchAtom, despatchKey, setDespatchBlindAtom } from "@/rpc/despatch";

/**
 * A despatch note (bill of lading) ready to print, outside the despatch page's layout: the PDF
 * (components/despatch/pdf/), shown in the browser's viewer, to print or download. Printing
 * records nothing: it can be printed and reprinted as often as needed.
 *
 * "Blind (no RL Packaging)" works like the tick on the pallet label page, but is saved on the
 * despatch (`setDespatchBlind`), so every reprint of a blind shipment stays blind.
 */
export const Route = createFileRoute("/_staff/despatches/$despatchNo_/print")({
  /** The planning view that opened it (a Ship button: Trello card 83), to go back to. */
  validateSearch: searchParams({ back: string }),
  component: DespatchNotePrintPage,
});

function BackToDespatch({ despatchNo }: { readonly despatchNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  const planning = planningBack(Route.useSearch().back);
  const navigate = useNavigate();
  if (planning !== null) {
    return (
      <a
        href={planning}
        className={className}
        onClick={(e) => {
          e.preventDefault();
          void navigate({ href: planning });
        }}
      >
        <ArrowLeftIcon className="size-3.5" />
        {planningBackLabel(planning)}
      </a>
    );
  }
  return despatchNo === null ? (
    <Link to="/despatches" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      BOLs
    </Link>
  ) : (
    <Link
      to="/despatches/$despatchNo"
      params={{ despatchNo: String(despatchNo) }}
      className={className}
    >
      <ArrowLeftIcon className="size-3.5" />
      BOL {despatchNo}
    </Link>
  );
}

function DespatchNotePrintPage() {
  const { despatchNo } = Route.useParams();
  const no = recordNo(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="BOL" back={<BackToDespatch despatchNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${despatchNo}" is not a BOL number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`BOL ${no}`} back={<BackToDespatch despatchNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <DespatchNotePrint despatchNo={no} />
    </ClientOnly>
  );
}

function DespatchNotePrint({ despatchNo }: { readonly despatchNo: number }) {
  const result = useAtomValue(despatchAtom(despatchNo));
  const canSetBlind = useAccess().canCall("setDespatchBlind");
  const despatch = AsyncResult.isSuccess(result) ? result.value : null;
  const printable = despatch !== null && despatch.status !== "cancelled";
  const despatches = useMemo(
    () => (despatch !== null && printable ? [despatch] : null),
    [despatch, printable],
  );
  /** Undefined until someone ticks or unticks it: the usual for the BOL (lib/customs.ts). */
  const [customs, setCustoms] = useState<boolean>();
  const input = useBolsPdfInput(despatches, customs);
  const title = `BOL ${despatchNo}`;
  const back = <BackToDespatch despatchNo={despatchNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`BOL ${despatchNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (despatch === null) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  if (!printable) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`BOL ${despatchNo} is cancelled: nothing was shipped on it.`]}
        />
      </PrintShell>
    );
  }
  const showCustoms = customs ?? customsByDefault(despatch);
  const gaps = customsGaps(despatch);
  return (
    <BolsPdfView
      input={input}
      title={title}
      back={back}
      fileName={bolsFileName([despatch])}
      actions={
        <>
          {hasCustomsPage(despatch) && (
            <Label className="text-sm font-normal">
              <Checkbox
                checked={showCustoms}
                onCheckedChange={(value) => setCustoms(value === true)}
              />
              Commercial invoice for customs
            </Label>
          )}
          {canSetBlind && <BlindToggle despatch={despatch} />}
        </>
      }
    >
      {needsWeight(despatch) && (
        <p className="text-warning-ink text-sm" role="note">
          This BOL has no gross weight, and a freight company charges by it: the paper leaves a
          blank to write it in. Correct BOL on the shipment sets it. The items' weights come from
          their board's lb/MSF (Setup &gt; Board grades).
        </p>
      )}
      {despatch.customs !== null && (
        <CustomsNote
          noPrices={!hasCustomsPage(despatch)}
          gaps={showCustoms ? gaps : null}
          onBlind={showCustoms && despatch.blind}
        />
      )}
    </BolsPdfView>
  );
}

/** What to know before printing a cross-border BOL's commercial invoice; nothing when it is ready. */
function CustomsNote({
  noPrices,
  gaps,
  onBlind,
}: {
  readonly noPrices: boolean;
  readonly gaps: string | null;
  readonly onBlind: boolean;
}) {
  const notes = [
    ...(noPrices
      ? [
          "This BOL ships outside Canada. Its commercial invoice for customs shows prices, so someone who can see prices has to print it.",
        ]
      : []),
    ...(gaps === null ? [] : [`The commercial invoice prints blanks to write in. ${gaps}`]),
    ...(onBlind
      ? ["The commercial invoice names RL Packaging and gives the prices: keep it for the border."]
      : []),
  ];
  if (notes.length === 0) return null;
  return (
    <div className="text-warning-ink grid gap-1 text-sm" role="note" data-testid="customs-note">
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}

function BlindToggle({ despatch }: { readonly despatch: DespatchDetail }) {
  const setBlind = useAtomSet(setDespatchBlindAtom, { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  // A blind note names only the consignee; turning blind off is always allowed.
  const allowed = despatch.blind || canPrintBlind(despatch);
  const reasonId = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label className="text-sm font-normal">
        <Checkbox
          checked={despatch.blind}
          disabled={saving || !allowed}
          aria-describedby={allowed ? undefined : reasonId}
          onCheckedChange={async (value) => {
            setSaving(true);
            const exit = await setBlind({
              payload: { despatchNo: despatch.despatchNo, blind: value === true },
              reactivityKeys: [despatchKey],
            });
            setSaving(false);
            if (Exit.isFailure(exit)) toast.error(mutationErrorMessage(exit.cause));
          }}
        />
        Blind (no RL Packaging)
      </Label>
      {!allowed && (
        <span id={reasonId} className="text-muted-foreground text-xs">
          Only to a named delivery address.
        </span>
      )}
    </div>
  );
}
