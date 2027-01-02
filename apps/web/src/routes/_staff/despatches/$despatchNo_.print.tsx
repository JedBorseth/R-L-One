import { useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useMemo, useState } from "react";
import { bolsFileName, canPrintBlind, needsWeight } from "@/components/despatch/bol-copy";
import { BolsPdfView, useBolsPdfInput } from "@/components/despatch/pdf/bol-pdf-view";
import { BackLink, PlanningBackLink } from "@/components/print/back-link";
import { NoDocument } from "@/components/print/no-document";
import { stockErrors } from "@/components/stock/rpc-errors";
import { TickLabel } from "@/components/tick-box";
import { useAccess } from "@/lib/access";
import { customsByDefault, customsGaps, hasCustomsPage } from "@/lib/customs";
import { inToast } from "@/lib/in-toast";
import { recordNo } from "@/lib/record-no";
import { searchParams, string } from "@/lib/search-params";
import { useSave } from "@/lib/use-save";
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
  return (
    <PlanningBackLink back={Route.useSearch().back}>
      {despatchNo === null ? (
        <BackLink to="/despatches">BOLs</BackLink>
      ) : (
        <BackLink to="/despatches/$despatchNo" params={{ despatchNo: String(despatchNo) }}>
          BOL {despatchNo}
        </BackLink>
      )}
    </PlanningBackLink>
  );
}

function DespatchNotePrintPage() {
  const { despatchNo } = Route.useParams();
  const no = recordNo(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <NoDocument
        title="BOL"
        back={<BackToDespatch despatchNo={null} />}
        why={`"${despatchNo}" is not a BOL number.`}
      />
    );
  }
  return (
    <ClientOnly
      fallback={<NoDocument title={`BOL ${no}`} back={<BackToDespatch despatchNo={no} />} />}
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
  const none = (why?: string) => <NoDocument title={title} back={back} why={why} />;
  if (AsyncResult.isFailure(result)) return none(`BOL ${despatchNo} was not found.`);
  if (despatch === null) return none();
  if (!printable) return none(`BOL ${despatchNo} is cancelled: nothing was shipped on it.`);
  const showCustoms = customs ?? customsByDefault(despatch);
  return (
    <BolsPdfView
      input={input}
      title={title}
      back={back}
      fileName={bolsFileName([despatch])}
      actions={
        <>
          {hasCustomsPage(despatch) && (
            <TickLabel checked={showCustoms} onChange={setCustoms}>
              Commercial invoice for customs
            </TickLabel>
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
          gaps={showCustoms ? customsGaps(despatch) : null}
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
    noPrices &&
      "This BOL ships outside Canada. Its commercial invoice for customs shows prices, so someone who can see prices has to print it.",
    gaps !== null && `The commercial invoice prints blanks to write in. ${gaps}`,
    onBlind &&
      "The commercial invoice names RL Packaging and gives the prices: keep it for the border.",
  ].filter((note) => note !== false);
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
  const save = useSave(setDespatchBlindAtom, [despatchKey], inToast(undefined, stockErrors));
  // A blind note names only the consignee; turning blind off is always allowed.
  const allowed = despatch.blind || canPrintBlind(despatch);
  const reasonId = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TickLabel
        checked={despatch.blind}
        disabled={save.busy || !allowed}
        aria-describedby={allowed ? undefined : reasonId}
        onChange={(blind) => void save.run({ despatchNo: despatch.despatchNo, blind })}
      >
        Blind (no RL Packaging)
      </TickLabel>
      {!allowed && (
        <span id={reasonId} className="text-muted-foreground text-xs">
          Only to a named delivery address.
        </span>
      )}
    </div>
  );
}
