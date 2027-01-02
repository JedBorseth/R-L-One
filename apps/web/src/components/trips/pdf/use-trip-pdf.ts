import { pdfMaker } from "@/components/pdf/kit/maker";
import { useMadePdf } from "@/components/pdf/pdf-view";
import type { TripPdf } from "./trip-pdf-doc";

const makeTripPdf = pdfMaker(
  () => import("./trip-pdf-file"),
  (m) => m.tripPdfFile,
);
const makeTripsPdf = pdfMaker(
  () => import("./trip-pdf-file"),
  (m) =>
    ({ title, docs }: TripsPdf) =>
      m.tripsPdfFile(title, docs),
);

/** The PDF of `doc` (null while its data loads), made again whenever `doc` changes. */
export const useTripPdf = (doc: TripPdf | null) => useMadePdf(doc, makeTripPdf);

/** Several trips' sheets, printed in one run under one title. */
export interface TripsPdf {
  readonly title: string;
  readonly docs: ReadonlyArray<TripPdf>;
}

/** The PDF of a run of sheets (null while they load), made again whenever `run` changes. */
export const useTripsPdf = (run: TripsPdf | null) => useMadePdf(run, makeTripsPdf);
