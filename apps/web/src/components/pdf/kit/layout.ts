import { pdf } from "@react-pdf/renderer";
import type { ReactElement } from "react";
import { makePrintable } from "./printable";

/**
 * What react-pdf laid out, read back: how many pages a document took, how full each is, which
 * tagged blocks landed on which page, and whether anything that may not break ran off the
 * bottom. react-pdf can't say how tall a document would be without setting it, so fitting
 * (fit.ts) renders and reads this.
 *
 * It relies on what react-pdf does not document: `Document`'s `onRender` is handed the
 * laid-out tree as `_INTERNAL__LAYOUT__DATA_`, and a block that may not break but is taller
 * than a page is squeezed into what is left of it (its texts keep their lines but get shorter
 * boxes) with only a console warning. That is why `@react-pdf/renderer` is pinned to an exact
 * version in package.json; `test/pdf-kit.test.tsx` fails if an upgrade changes either.
 */

/** A node of react-pdf's laid-out tree: the document, its pages, and what is on them. */
export interface LaidOutNode {
  readonly type: string;
  readonly props?: Readonly<Record<string, unknown>>;
  readonly box?: {
    readonly top: number;
    readonly left: number;
    readonly width: number;
    readonly height: number;
    readonly paddingTop?: number;
    readonly paddingBottom?: number;
  };
  readonly style?: { readonly position?: string };
  /** A text's lines, as react-pdf broke it. */
  readonly lines?: ReadonlyArray<{ readonly box?: { readonly height: number } }> | null;
  readonly children?: ReadonlyArray<LaidOutNode>;
}

/** Given the laid-out document, once react-pdf has set it. */
export type OnLayout = (layout: LaidOutNode) => void;

/** `Document`'s `onRender`, handing `onLayout` the laid-out tree. */
export const layoutCallback =
  (onLayout: OnLayout) =>
  (params: unknown): void => {
    const layout = (params as { _INTERNAL__LAYOUT__DATA_?: LaidOutNode } | undefined)
      ?._INTERNAL__LAYOUT__DATA_;
    if (layout === undefined) {
      throw new Error(
        "react-pdf no longer hands Document's onRender its layout: see components/pdf/kit/README.md",
      );
    }
    onLayout(layout);
  };

/**
 * Props that tag a block so it can be found among the laid-out pages (`PageLayout.tags`);
 * spread them on a `View`. The tag draws nothing.
 */
export const pdfTag = (name: string) => ({ tag: name }) as object;

/** One laid-out page. */
export interface PageLayout {
  /**
   * How far down the room inside the margins the lowest thing in the flow reaches, 0 to 1
   * (a `fixed` footer or anything `position: absolute` doesn't count). Over 1 is an overflow.
   */
  readonly fill: number;
  /** Something that may not break was taller than the room it had and runs off the page. */
  readonly overflow: boolean;
  /** The `pdfTag`s of the blocks on the page. */
  readonly tags: ReadonlySet<string>;
}

/** Overflows smaller than this many points are rounding. */
const SLACK = 0.5;

/** Each page of a laid-out document. */
export const readPages = (doc: LaidOutNode): ReadonlyArray<PageLayout> =>
  (doc.children ?? []).map((page) => {
    const tags = new Set<string>();
    let squeezed = false;
    const top = page.box?.paddingTop ?? 0;
    const room = (page.box?.height ?? 0) - top - (page.box?.paddingBottom ?? 0);
    // A block parted across pages is laid out as tall as the page, so measure to its contents.
    const bottom = (node: LaidOutNode, origin: number): number => {
      if (node.style?.position === "absolute" || !node.box) return 0;
      if (typeof node.props?.tag === "string") tags.add(node.props.tag);
      // A text with a shorter box than its lines was squeezed onto a page too short for it.
      const lines = (node.lines ?? []).reduce((h, l) => h + (l.box?.height ?? 0), 0);
      if (node.type === "TEXT" && node.box.height + SLACK < lines) squeezed = true;
      const nodeTop = origin + node.box.top;
      const boxed = (node.children ?? []).filter((c) => c.box);
      return boxed.length === 0
        ? nodeTop + node.box.height
        : Math.max(...boxed.map((c) => bottom(c, nodeTop)));
    };
    const lowest = Math.max(top, ...(page.children ?? []).map((c) => bottom(c, 0)));
    return {
      fill: room > 0 ? (lowest - top) / room : 0,
      overflow: squeezed || lowest - top > room + SLACK,
      tags,
    };
  });

/** A document's PDF and its pages, as react-pdf set them. */
export interface Rendered {
  readonly blob: Blob;
  readonly pageCount: number;
  readonly pages: ReadonlyArray<PageLayout>;
}

/**
 * Renders a document and reads its pages. `doc` makes the document, passing `onLayout` to its
 * `PdfDocument`.
 */
export const renderPdf = async (doc: (onLayout: OnLayout) => ReactElement): Promise<Rendered> => {
  const layouts: Array<ReadonlyArray<PageLayout>> = [];
  const made = pdf(
    doc((layout) => {
      layouts.push(readPages(layout));
    }) as Parameters<typeof pdf>[0],
  );
  const { document } = made.container as { readonly document: Parameters<typeof makePrintable>[0] };
  makePrintable(document);
  const blob = await made.toBlob();
  const pages = layouts.at(-1);
  if (pages === undefined) throw new Error("The PDF document was not given onLayout");
  return { blob, pages, pageCount: pages.length };
};
