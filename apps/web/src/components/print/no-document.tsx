import type { ReactNode } from "react";
import { DocumentSkeleton, PrintNotice, PrintShell } from "./print-page";

/** A print page without its document: `why` there is none, or its outline while it loads. */
export function NoDocument({
  title,
  back,
  heading = "Can't print",
  why,
}: {
  readonly title: string;
  readonly back: ReactNode;
  readonly heading?: string;
  readonly why?: string | undefined;
}) {
  return (
    <PrintShell title={title} back={back}>
      {why === undefined ? <DocumentSkeleton /> : <PrintNotice title={heading} reasons={[why]} />}
    </PrintShell>
  );
}
