import { useMatches, useRouterState } from "@tanstack/react-router";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { navItemFor } from "@/components/app/nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  anchorOf,
  type HelpEntry,
  type Loaded,
  linkedPage,
  loadHelpPage,
  pagesForScreen,
  screenOfRoute,
  searchHelp,
  useHelpIndex,
} from "./help-pages";
import { type HelpView, showHelp, useHelpView } from "./help-store";

/** Where the whole guide starts: what RL One is and how it is laid out. */
const START = "general/README.md";

/**
 * Help beside the screen it is about: the user guide's pages for this screen, a search over all of
 * them, and the page picked. It is not modal, so the steps can be followed with it open.
 */
export function HelpPanel() {
  const view = useHelpView();
  return (
    <Sheet modal={false} open={view !== null} onOpenChange={(open) => !open && showHelp(null)}>
      <SheetContent
        className="w-full gap-0 sm:max-w-md"
        onInteractOutside={(e) => e.preventDefault()}
      >
        {view && <HelpBody view={view} />}
      </SheetContent>
    </Sheet>
  );
}

function HelpBody({ view }: { readonly view: HelpView }) {
  const index = useHelpIndex(true);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const routeId = useMatches({ select: (matches) => matches[matches.length - 1]?.routeId ?? "" });
  const [search, setSearch] = useState("");
  /** The pages opened one from another; a page opened from outside the panel starts it again. */
  const [trail, setTrail] = useState<ReadonlyArray<string>>(view.at === "page" ? [view.path] : []);
  const [opened, setOpened] = useState(view);
  if (opened !== view) {
    setOpened(view);
    setTrail(view.at === "page" ? [view.path] : []);
    setSearch("");
  }
  const path = trail.at(-1);
  const open = (next: string) => setTrail((t) => [...t, next]);

  const pages = typeof index === "object" ? index.value : [];
  const screen = screenOfRoute(routeId);
  const item = navItemFor(pathname);
  const about = pagesForScreen(pages, screen, item?.to === pathname ? item.title : undefined);
  const found = searchHelp(pages, search, 20);
  const page = pages.find((p) => p.path === path?.split("#")[0]);

  if (path !== undefined) {
    return (
      <>
        <SheetHeader className="border-b px-5 py-4 pr-12">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground -ml-2 h-7 w-fit px-2"
            onClick={() => setTrail((t) => t.slice(0, -1))}
          >
            <ArrowLeftIcon /> {trail.length > 1 ? "Back" : "All help"}
          </Button>
          <SheetTitle>{page?.title ?? "Help"}</SheetTitle>
          <SheetDescription>{page?.summary ?? ""}</SheetDescription>
        </SheetHeader>
        <PageText key={path} at={path} onOpen={open} />
      </>
    );
  }
  return (
    <>
      <SheetHeader className="border-b px-5 py-4 pr-12">
        <SheetTitle>Help</SheetTitle>
        <SheetDescription>How to use RL One, screen by screen.</SheetDescription>
        <div className="relative mt-2">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            type="search"
            aria-label="Search help"
            placeholder="What do you want to do?"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {index === "loading" ? (
          <Loading />
        ) : index === "failed" ? (
          <Failed />
        ) : search.trim() !== "" ? (
          found.length > 0 ? (
            <PageList heading="Help pages" pages={found} onOpen={open} />
          ) : (
            <p className="text-muted-foreground px-2 text-sm">
              No help page matches. Try the name of the screen or the thing you are working on.
            </p>
          )
        ) : (
          <div className="grid gap-5">
            {about.length > 0 && (
              <PageList heading="About this screen" pages={about} onOpen={open} />
            )}
            <PageList
              heading="Getting started"
              pages={pages.filter((p) => p.path === START || p.path === "glossary.md")}
              onOpen={open}
            />
          </div>
        )}
      </div>
    </>
  );
}

const Loading = () => (
  <div role="status" aria-busy="true" aria-label="Loading help" className="grid gap-3 px-2">
    <Skeleton className="h-10 rounded-lg" />
    <Skeleton className="h-10 rounded-lg" />
    <Skeleton className="h-10 rounded-lg" />
  </div>
);

const Failed = () => (
  <p role="alert" className="text-muted-foreground px-2 text-sm">
    Couldn't load help. Check your connection, then close it and open it again.
  </p>
);

function PageList({
  heading,
  pages,
  onOpen,
}: {
  readonly heading: string;
  readonly pages: ReadonlyArray<HelpEntry>;
  readonly onOpen: (path: string) => void;
}) {
  return (
    <section aria-label={heading}>
      <h3 className="text-muted-foreground mb-1 px-2 text-xs font-medium">{heading}</h3>
      <ul>
        {pages.map((p) => (
          <li key={p.path}>
            <button
              type="button"
              className="hover:bg-accent focus-visible:ring-ring/50 w-full rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-[3px]"
              onClick={() => onOpen(p.path)}
            >
              <span className="block text-sm font-medium">{p.title}</span>
              <span className="text-muted-foreground line-clamp-2 text-xs">{p.summary}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const textOf = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(textOf).join("")
      : node !== null && typeof node === "object" && "props" in node
        ? textOf((node.props as { readonly children?: ReactNode }).children)
        : "";

/** A page of the guide. Its links to other pages open here; one that leaves the guide is plain. */
function PageText({
  at,
  onOpen,
}: {
  readonly at: string;
  readonly onOpen: (path: string) => void;
}) {
  const [path, anchor = ""] = at.split("#");
  const [text, setText] = useState<Loaded<string | null>>("loading");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    loadHelpPage(path ?? "").then(
      (value) => current && setText({ value }),
      () => current && setText("failed"),
    );
    return () => {
      current = false;
    };
  }, [path]);
  const shown = typeof text === "object";
  useEffect(() => {
    if (!shown || anchor === "") return;
    for (const heading of box.current?.querySelectorAll("[data-anchor]") ?? []) {
      if (heading.getAttribute("data-anchor") === anchor) heading.scrollIntoView();
    }
  }, [shown, anchor]);

  const components: Components = {
    // The panel's own title is the page's.
    h1: () => null,
    h2: ({ children }) => (
      <h3 data-anchor={anchorOf(textOf(children))} className="mt-6 mb-2 text-sm font-semibold">
        {children}
      </h3>
    ),
    h3: ({ children }) => (
      <h4 data-anchor={anchorOf(textOf(children))} className="mt-4 mb-1 text-sm font-medium">
        {children}
      </h4>
    ),
    a: ({ href = "", children }) => {
      const linked = linkedPage(path ?? "", href);
      if (linked) {
        return (
          <button
            type="button"
            className="text-brand-ink cursor-pointer text-left underline underline-offset-2"
            onClick={() => onOpen(linked.anchor ? `${linked.path}#${linked.anchor}` : linked.path)}
          >
            {children}
          </button>
        );
      }
      return /^https?:/.test(href) ? (
        <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {children}
        </a>
      ) : (
        <span>{children}</span>
      );
    },
    table: ({ children }) => (
      <div className="my-3 overflow-x-auto">
        <table className="w-full text-left text-xs">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border-b py-1.5 pr-3 font-medium">{children}</th>,
    td: ({ children }) => <td className="border-b py-1.5 pr-3 align-top">{children}</td>,
    code: ({ children }) => (
      <code className="bg-muted rounded px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
    ),
  };

  return (
    <div
      ref={box}
      className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm leading-relaxed [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
    >
      {text === "loading" ? (
        <Loading />
      ) : text === "failed" || text.value === null ? (
        <Failed />
      ) : (
        <Markdown remarkPlugins={[remarkGfm]} components={components}>
          {text.value}
        </Markdown>
      )}
    </div>
  );
}

export default HelpPanel;
