import type { ComponentType, ReactNode } from "react";
import { CustomerLink, SupplierLink } from "@/components/links";

/**
 * The room of a customer's or supplier's name in a list. One too long for a line goes onto more,
 * three at most (the whole of it is in the tooltip, and on paper). In a list too wide for the
 * screen it gives way last of the columns of text, and only as far as the table needs: put
 * `data-name` on the same element (`data-table/fit.ts`).
 */
const nameRoom =
  "line-clamp-3 w-max max-w-60 whitespace-normal wrap-break-word min-[1800px]:max-w-80 print:line-clamp-none print:w-auto print:min-w-32 print:max-w-none";

/** A name with its code after it, in a row that is itself the link. */
export function NameAndCode({ name, code }: { readonly name: string; readonly code: string }) {
  return (
    <span data-name="" title={`${name} ${code}`} className={nameRoom}>
      <span className="font-medium">{name}</span>{" "}
      <span className="text-muted-foreground font-mono text-[11.5px] whitespace-nowrap">
        {code}
      </span>
    </span>
  );
}

/** A record's code with its name beside it, both in the one link. */
function CodeAndName({
  link: RecordLink,
  code,
  name,
}: {
  readonly link: ComponentType<{ code: string; children?: ReactNode }>;
  readonly code: string;
  readonly name: string | null;
}) {
  if (!name) {
    return (
      <span data-whole="">
        <RecordLink code={code} />
      </span>
    );
  }
  return (
    <RecordLink code={code}>
      <span data-name="" title={`${code} ${name}`} className={nameRoom}>
        <span className="whitespace-nowrap">{code}</span>{" "}
        <span className="text-muted-foreground font-sans">{name}</span>
      </span>
    </RecordLink>
  );
}

export function SupplierCell({ code, name }: { readonly code: string; readonly name: string }) {
  return <CodeAndName link={SupplierLink} code={code} name={name} />;
}

export function CustomerCell({
  code,
  name,
}: {
  readonly code: string | null;
  readonly name: string | null;
}) {
  if (code === null) return <span className="text-muted-foreground/60">—</span>;
  return <CodeAndName link={CustomerLink} code={code} name={name} />;
}

/** A name in a column of its own, with the same room: in a link, or with a town after it. */
export function NameCell({
  text,
  children = text,
}: {
  readonly text: string;
  readonly children?: ReactNode;
}) {
  if (text.trim() === "") return <span className="text-muted-foreground/60">—</span>;
  return (
    <span data-name="" title={text} className={nameRoom}>
      {children}
    </span>
  );
}
