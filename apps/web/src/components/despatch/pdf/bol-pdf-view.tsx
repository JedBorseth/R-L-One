import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ComponentProps, useMemo } from "react";
import { pdfMaker } from "@/components/pdf/kit/maker";
import { PdfView, useMadePdf } from "@/components/pdf/pdf-view";
import { companySettingsAtom } from "@/rpc/invoices";

/** What the BOL PDF is made of; keep it the same object until the data changes. */
export interface BolsPdfInput {
  readonly despatches: ReadonlyArray<DespatchDetail>;
  /** RL Packaging's details (Setup > Company), or null when they couldn't be loaded. */
  readonly company: CompanySettings | null;
  /** Print the commercial invoice for customs, or not; undefined for the usual (lib/customs.ts). */
  readonly customs: boolean | undefined;
}

/**
 * The BOL PDF's input once Setup › Company has loaded too (it prints "Shipped from"); null
 * until then, and while `despatches` is null. Settings that fail to load print the bare name.
 * Keep `despatches` the same array until they change.
 */
export function useBolsPdfInput(
  despatches: ReadonlyArray<DespatchDetail> | null,
  customs?: boolean,
): BolsPdfInput | null {
  const result = useAtomValue(companySettingsAtom);
  // The settings themselves, not the result: refreshing them must not make the PDF again.
  const loaded = !AsyncResult.isInitial(result);
  const company = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(
    () => (despatches === null || !loaded ? null : { despatches, company, customs }),
    [despatches, loaded, company, customs],
  );
}

const makeBols = pdfMaker(
  () =>
    import("./bol-pdf-file").then(
      (m) => (input: BolsPdfInput) => m.bolPdfFile(input.despatches, input.company, input.customs),
    ),
  "There is no BOL to print",
);
const makeDraft = pdfMaker(() => import("./bol-pdf-file").then((m) => m.draftBolPdfFile));

type ShellProps = Omit<ComponentProps<typeof PdfView>, "pdf" | "frameTitle">;

/** One or more BOLs (each from a new page), once `input` has loaded (null until then). */
export const BolsPdfView = ({
  input,
  ...shell
}: ShellProps & { readonly input: BolsPdfInput | null }) => (
  <PdfView
    pdf={useMadePdf(input, makeBols)}
    frameTitle={`${shell.fileName} PDF`}
    waitMs={3000}
    {...shell}
  />
);

/** A draft BOL on its one page. */
export const DraftBolPdfView = ({
  draft,
  ...shell
}: ShellProps & { readonly draft: DraftDespatch }) => (
  <PdfView
    pdf={useMadePdf(draft, makeDraft)}
    frameTitle={`${shell.fileName} PDF`}
    waitMs={3000}
    {...shell}
  />
);
