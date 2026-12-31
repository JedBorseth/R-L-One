import type { ComponentType, ReactNode } from "react";
import { CustomerLink, SupplierLink } from "@/components/links";
import { cutShort } from "@/components/one-line";
import { cn } from "@/lib/utils";

/**
 * A record's code with its name beside it as far as it fits, both in the one link. In a list too
 * wide for the screen the name is cut shorter still (`data-cut-name`, `data-table/fit.ts`).
 */
function CodeAndName({
  link: RecordLink,
  code,
  name,
  className,
}: {
  readonly link: ComponentType<{ code: string; children?: ReactNode }>;
  readonly code: string;
  readonly name: string | null;
  readonly className?: string | undefined;
}) {
  return (
    <RecordLink code={code}>
      <span
        data-whole=""
        data-cut-name={name ? "" : undefined}
        title={name ? `${code} ${name}` : code}
        className={cn(
          "flex max-w-36 items-baseline gap-1.5 min-[1400px]:max-w-44 min-[1800px]:max-w-64 print:max-w-none",
          className,
        )}
      >
        <span>{code}</span>{" "}
        {name && (
          <span className={cn("text-muted-foreground min-w-0 font-sans", cutShort)}>{name}</span>
        )}
      </span>
    </RecordLink>
  );
}

export function SupplierCell({
  code,
  name,
  className,
}: {
  readonly code: string;
  readonly name: string;
  readonly className?: string;
}) {
  return <CodeAndName link={SupplierLink} code={code} name={name} className={className} />;
}

export function CustomerCell({
  code,
  name,
  className,
}: {
  readonly code: string | null;
  readonly name: string | null;
  readonly className?: string;
}) {
  if (code === null) return <span className="text-muted-foreground/60">—</span>;
  return <CodeAndName link={CustomerLink} code={code} name={name} className={className} />;
}
