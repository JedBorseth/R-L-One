import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";

/** The classes of the link above a print page that leads back. */
export const BACK =
  "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";
export const BackArrow = () => <ArrowLeftIcon className="size-3.5" />;

/** Back to the trips of `date`, else of today. */
export function BackToTrips({ date }: { readonly date?: string }) {
  return (
    <Link to="/trips" search={date ? { date } : {}} className={BACK}>
      <BackArrow />
      Trips
    </Link>
  );
}

/** A print page with no PDF on it: why it can't be made, why there is nothing to, or still loading. */
export function NoPdf({
  title,
  back,
  cant,
  nothing,
}: {
  readonly title: string;
  readonly back: ReactNode;
  readonly cant?: string;
  readonly nothing?: string;
}) {
  const why = cant ?? nothing;
  return (
    <PrintShell title={title} back={back}>
      {why === undefined ? (
        <DocumentSkeleton />
      ) : (
        <PrintNotice
          title={cant === undefined ? "Nothing to print" : "Can't print"}
          reasons={[why]}
        />
      )}
    </PrintShell>
  );
}
