import { useAtomValue } from "@effect/atom-react";
import type { DraftDespatch } from "@rl-one/domain";
import { ClientOnly, createFileRoute, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo } from "react";
import { draftBolFileName } from "@/components/despatch/bol-copy";
import { draftLabel } from "@/components/despatch/model";
import { DraftBolPdfView } from "@/components/despatch/pdf/bol-pdf-view";
import { BackLink, PlanningBackLink } from "@/components/print/back-link";
import { NoDocument } from "@/components/print/no-document";
import { useAccess } from "@/lib/access";
import { inToast } from "@/lib/in-toast";
import { planningBack } from "@/lib/planning-back";
import { recordNo } from "@/lib/record-no";
import { searchParams, string } from "@/lib/search-params";
import { useSave } from "@/lib/use-save";
import { despatchKey, draftDespatchAtom, markDraftDespatchPrintedAtom } from "@/rpc/despatch";
import { tripsKey } from "@/rpc/trips";

/**
 * A draft despatch note ready to print for picking: the draft BOL PDF on its one page
 * (components/despatch/pdf/draft-bol-pdf.tsx), shown in the browser's viewer. Print records
 * when it was printed and by whom (the delivery board's Print BOL / Reprint BOL). Opened from a planning view (the board,
 * or a Ship button's "Save as draft": Trello card 83), `back` is its address: Back, and
 * printing, return there.
 */
export const Route = createFileRoute("/_staff/despatches/drafts/$draftNo_/print")({
  validateSearch: searchParams({ back: string }),
  component: DraftNotePrintPage,
});

function Back({ draftNo }: { readonly draftNo: number | null }) {
  return (
    <PlanningBackLink back={Route.useSearch().back}>
      {draftNo === null ? (
        <BackLink to="/despatch">Shipping</BackLink>
      ) : (
        <BackLink to="/despatches/drafts/$draftNo" params={{ draftNo: String(draftNo) }}>
          Draft note {draftLabel(draftNo)}
        </BackLink>
      )}
    </PlanningBackLink>
  );
}

function DraftNotePrintPage() {
  const { draftNo } = Route.useParams();
  const no = recordNo(draftNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <NoDocument
        title="Draft note"
        back={<Back draftNo={null} />}
        why={`"${draftNo}" is not a draft note number.`}
      />
    );
  }
  return (
    <ClientOnly
      fallback={<NoDocument title={`Draft note ${draftLabel(no)}`} back={<Back draftNo={no} />} />}
    >
      <DraftNotePrint draftNo={no} />
    </ClientOnly>
  );
}

function DraftNotePrint({ draftNo }: { readonly draftNo: number }) {
  const result = useAtomValue(draftDespatchAtom(draftNo));
  const title = `Draft note ${draftLabel(draftNo)}`;
  const back = <Back draftNo={draftNo} />;
  const none = (why?: string) => <NoDocument title={title} back={back} why={why} />;
  if (AsyncResult.isFailure(result)) return none(`${title} was not found.`);
  if (!AsyncResult.isSuccess(result)) return none();
  const draft = result.value;
  if (draft.status !== "open")
    return none(
      draft.status === "confirmed"
        ? `The draft is confirmed as BOL ${draft.despatchNo}: print the BOL instead.`
        : "The draft is cancelled.",
    );
  return <DraftPrint draft={draft} title={title} back={back} />;
}

/**
 * The draft's PDF. Print records the print, then goes back to the delivery board if that
 * opened the page.
 */
function DraftPrint({
  draft,
  title,
  back,
}: {
  readonly draft: DraftDespatch;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const markPrinted = useSave(markDraftDespatchPrintedAtom, [despatchKey, tripsKey], inToast());
  const canRecord = useAccess().canCall("markDraftDespatchPrinted");
  const board = planningBack(Route.useSearch().back);
  const navigate = useNavigate();
  // Printing records when it was printed, which loads the draft again: the PDF prints none of
  // that, so it isn't made again (and swapped out from under the print dialog).
  const { printedAt: _, printedBy: __, ...printed } = draft;
  const content = JSON.stringify(printed);
  // The same draft object while what it prints is the same.
  const shown = useMemo(() => draft, [content]);
  return (
    <DraftBolPdfView
      draft={shown}
      title={title}
      back={back}
      fileName={draftBolFileName(draft)}
      onPrint={async () => {
        if (canRecord) await markPrinted.run({ draftNo: draft.draftNo });
      }}
      onPrinted={board === null ? undefined : () => void navigate({ href: board })}
    />
  );
}
