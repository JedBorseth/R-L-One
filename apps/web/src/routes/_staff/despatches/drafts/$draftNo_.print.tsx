import { useAtomValue } from "@effect/atom-react";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { DraftNoteDocument } from "@/components/despatch/draft-note-document";
import { draftLabel } from "@/components/despatch/model";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { draftDespatchAtom } from "@/rpc/despatch";

/** A draft despatch note ready to print for picking. Printing records nothing. */
export const Route = createFileRoute("/_staff/despatches/drafts/$draftNo_/print")({
  component: DraftNotePrintPage,
});

function Back({ draftNo }: { readonly draftNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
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
  const no = Number(draftNo);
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
  return (
    <PrintShell title={title} back={back} actions={<PrintButton />}>
      <DraftNoteDocument draft={draft} />
    </PrintShell>
  );
}
