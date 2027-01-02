import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Code } from "@/components/app/page";

/** Why a kit's assembly labour is nothing, or less than it takes: machines Setup has no rate for. */
export function UnratedMachines({ machines }: { readonly machines: ReadonlyArray<string> }) {
  if (machines.length === 0) return null;
  return (
    <p className="text-warning-ink text-xs">
      {`No labour rate in Setup › Machines for ${machines.join(", ")}, so that labour counts as nothing here. An item made from a quote has that quote's labour in its price breaks.`}
    </p>
  );
}

/** A kit's or component's number, linked to its item; `specNo` is null for a bought-in part. */
export const KitItem = ({
  specNo,
  children,
}: {
  readonly specNo: string | null;
  readonly children: ReactNode;
}) =>
  specNo === null ? (
    <Code>{children}</Code>
  ) : (
    <Link
      to="/specs/$specNo"
      params={{ specNo }}
      search={{}}
      className="hover:text-brand underline-offset-4 hover:underline"
    >
      <Code>{children}</Code>
    </Link>
  );
