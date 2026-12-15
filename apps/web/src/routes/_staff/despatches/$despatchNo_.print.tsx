import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { canPrintBlind, DespatchNoteDocument } from "@/components/despatch/despatch-note-document";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { despatchAtom, despatchKey, setDespatchBlindAtom } from "@/rpc/despatch";
import { companySettingsAtom } from "@/rpc/invoices";

/**
 * A despatch note (bill of lading) ready to print, outside the despatch page's layout.
 * Printing records nothing: it can be printed and reprinted as often as needed.
 *
 * "Blind (no RL Packaging)" works like the tick on the pallet label page, but is saved on the
 * despatch (`setDespatchBlind`), so every reprint of a blind shipment stays blind.
 */
export const Route = createFileRoute("/_staff/despatches/$despatchNo_/print")({
  component: DespatchNotePrintPage,
});

function BackToDespatch({ despatchNo }: { readonly despatchNo: number | null }) {
  const className =
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
  return despatchNo === null ? (
    <Link to="/despatches" className={className}>
      <ArrowLeftIcon className="size-3.5" />
      Despatch notes
    </Link>
  ) : (
    <Link
      to="/despatches/$despatchNo"
      params={{ despatchNo: String(despatchNo) }}
      className={className}
    >
      <ArrowLeftIcon className="size-3.5" />
      Despatch note {despatchNo}
    </Link>
  );
}

function DespatchNotePrintPage() {
  const { despatchNo } = Route.useParams();
  const no = Number(despatchNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Despatch note" back={<BackToDespatch despatchNo={null} />}>
        <PrintNotice
          title="Can't print"
          reasons={[`"${despatchNo}" is not a despatch note number.`]}
        />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Despatch note ${no}`} back={<BackToDespatch despatchNo={no} />}>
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
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const canSetBlind = useAccess().canCall("setDespatchBlind");
  const title = `Despatch note ${despatchNo}`;
  const back = <BackToDespatch despatchNo={despatchNo} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Despatch note ${despatchNo} was not found.`]} />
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
  const despatch = result.value;
  if (despatch.status === "cancelled") {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`Despatch note ${despatchNo} is cancelled: nothing was shipped on it.`]}
        />
      </PrintShell>
    );
  }
  return (
    <PrintShell
      title={title}
      back={back}
      actions={
        <>
          {canSetBlind && <BlindToggle despatch={despatch} />}
          <PrintButton />
        </>
      }
    >
      <DespatchNoteDocument despatch={despatch} company={company} />
    </PrintShell>
  );
}

function BlindToggle({ despatch }: { readonly despatch: DespatchDetail }) {
  const setBlind = useAtomSet(setDespatchBlindAtom, { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  // A blind note names only the consignee; turning blind off is always allowed.
  const allowed = despatch.blind || canPrintBlind(despatch);
  return (
    <Label
      className="text-sm font-normal"
      title={
        allowed
          ? undefined
          : "Only a despatch to a named delivery address can print blind: a blind note never shows the customer's own name or address."
      }
    >
      <Checkbox
        checked={despatch.blind}
        disabled={saving || !allowed}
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
  );
}
