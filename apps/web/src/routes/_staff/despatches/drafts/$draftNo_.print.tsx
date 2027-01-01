import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DraftDespatch } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { toast } from "sonner";
import { draftBolFileName } from "@/components/despatch/bol-copy";
import { draftLabel } from "@/components/despatch/model";
import { DraftBolPdfView } from "@/components/despatch/pdf/bol-pdf-view";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { planningBack, planningBackLabel } from "@/lib/planning-back";
import { recordNo } from "@/lib/record-no";
import { searchParams, string } from "@/lib/search-params";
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

/** The planning view to go back to, if it opened this page. */
const boardBack = planningBack;

function Back({ draftNo }: { readonly draftNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  const board = boardBack(Route.useSearch().back);
  const navigate = useNavigate();
  if (board !== null) {
    return (
      <a
        href={board}
        className={className}
        onClick={(e) => {
          e.preventDefault();
          void navigate({ href: board });
        }}
      >
        <ArrowLeftIcon className="size-3.5" />
        {planningBackLabel(board)}
      </a>
    );
  }
  return draftNo === null ? (
    <Link to="/despatch" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Shipping
    </Link>
  ) : (
    <Link
      to="/despatches/drafts/$draftNo"
      params={{ draftNo: String(draftNo) }}
      className={className}
    >
      <ArrowLeftIcon className="size-3.5" />
      Draft note {draftLabel(draftNo)}
    </Link>
  );
}

function DraftNotePrintPage() {
  const { draftNo } = Route.useParams();
  const no = recordNo(draftNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Draft note" back={<Back draftNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${draftNo}" is not a draft note number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Draft note ${draftLabel(no)}`} back={<Back draftNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <DraftNotePrint draftNo={no} />
    </ClientOnly>
  );
}

function DraftNotePrint({ draftNo }: { readonly draftNo: number }) {
  const result = useAtomValue(draftDespatchAtom(draftNo));
  const title = `Draft note ${draftLabel(draftNo)}`;
  const back = <Back draftNo={draftNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`Draft note ${draftLabel(draftNo)} was not found.`]}
        />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const draft = result.value;
  if (draft.status !== "open") {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[
            draft.status === "confirmed"
              ? `The draft is confirmed as BOL ${draft.despatchNo}: print the BOL instead.`
              : "The draft is cancelled.",
          ]}
        />
      </PrintShell>
    );
  }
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
  const markPrinted = useAtomSet(markDraftDespatchPrintedAtom, { mode: "promiseExit" });
  const canRecord = useAccess().canCall("markDraftDespatchPrinted");
  const board = boardBack(Route.useSearch().back);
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
        if (!canRecord) return;
        const exit = await markPrinted({
          payload: { draftNo: draft.draftNo },
          reactivityKeys: [despatchKey, tripsKey],
        });
        if (!Exit.isSuccess(exit))
          toast.error(describeExit(exit) ?? "Couldn't record the draft note as printed");
      }}
      onPrinted={board === null ? undefined : () => void navigate({ href: board })}
    />
  );
}
