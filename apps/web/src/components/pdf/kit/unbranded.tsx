import { Document } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { layoutCallback, type OnLayout } from "./layout";

/**
 * A PDF that names nobody, for a document shipped on a customer's behalf (a blind BOL): as
 * `PdfDocument` (page.tsx), but its Author, Creator and Producer are left empty, so nothing in
 * the file says R&L Packaging or RL One made it. react-pdf writes "react-pdf" unless they are
 * given, so they are given as "". Keep R&L's name out of `title` too: a viewer shows it and a
 * download is named by it.
 */
export function UnbrandedPdfDocument({
  title,
  onLayout,
  children,
}: {
  readonly title: string;
  readonly onLayout?: OnLayout | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Document
      title={title}
      author=""
      creator=""
      producer=""
      language="en-CA"
      {...(onLayout ? { onRender: layoutCallback(onLayout) } : {})}
    >
      {children}
    </Document>
  );
}
