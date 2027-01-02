import { useAtomValue } from "@effect/atom-react";
import type { SamplePackingSlip } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { PdfView, useMadePdf } from "@/components/pdf/pdf-view";
import { BackLink } from "@/components/print/back-link";
import { NoDocument } from "@/components/print/no-document";
import { makePackingSlipPdf, packingSlipTitle } from "@/components/specs/pdf/make-packing-slip-pdf";
import { describeCause } from "@/lib/errors";
import { date } from "@/lib/format";
import { recordNo } from "@/lib/record-no";
import { companySettingsAtom } from "@/rpc/invoices";
import { samplePackingSlipQuery } from "@/rpc/specs";

/** The packing slip that goes with a sample, as a PDF made in the browser to print. */
export const Route = createFileRoute("/_staff/samples_/$id/packing-slip")({
  component: PackingSlipPage,
});

const TITLE = "Packing slip";

const back = <BackLink to="/samples">Samples</BackLink>;

function PackingSlipPage() {
  const { id } = Route.useParams();
  const no = recordNo(id);
  if (!Number.isInteger(no) || no <= 0) {
    return <NoDocument title={TITLE} back={back} why="There is no such sample." />;
  }
  return (
    <ClientOnly fallback={<NoDocument title={TITLE} back={back} />}>
      <PackingSlip id={no} />
    </ClientOnly>
  );
}

function PackingSlip({ id }: { readonly id: number }) {
  const result = useAtomValue(samplePackingSlipQuery(id));
  if (AsyncResult.isSuccess(result)) return <SlipLoaded slip={result.value} />;
  const refused = AsyncResult.isFailure(result) && !Cause.hasInterruptsOnly(result.cause);
  return (
    <NoDocument title={TITLE} back={back} why={refused ? describeCause(result.cause) : undefined} />
  );
}

function SlipLoaded({ slip }: { readonly slip: SamplePackingSlip }) {
  const settings = useAtomValue(companySettingsAtom);
  const loading = AsyncResult.isInitial(settings);
  const company = AsyncResult.isSuccess(settings) ? settings.value : null;
  const input = useMemo(() => (loading ? null : { slip, company }), [slip, company, loading]);
  const pdf = useMadePdf(input, makePackingSlipPdf);
  const title = packingSlipTitle(slip);
  return (
    <PdfView pdf={pdf} fileName={title} title={title} frameTitle="Packing slip PDF" back={back}>
      <p className="text-muted-foreground text-sm">
        Sent {date(slip.sample.sentOn)}
        {slip.sample.sentVia ? ` by ${slip.sample.sentVia}` : ""}.
        {slip.sample.sentTo ? "" : " No address was recorded, so it names only the customer."}
      </p>
    </PdfView>
  );
}
