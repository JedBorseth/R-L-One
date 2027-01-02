import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerNodePdfFonts } from "./node-fonts.ts";

interface Drawn {
  readonly blob: Blob;
  readonly pageCount: number;
}

/**
 * Draws PDFs into the folder named on the command line, or `rl-one-<name>-pdf` in the system's
 * temp directory. What it returns writes `<file>.pdf` there and says how many pages it took, how
 * it was set and how long it took to make.
 */
export const drawsTo = (name: string) => {
  const outDir = process.argv[2] ?? join(tmpdir(), `rl-one-${name}-pdf`);
  mkdirSync(outDir, { recursive: true });
  registerNodePdfFonts();
  return async <Made extends Drawn>(
    file: string,
    make: () => Promise<Made | null>,
    how: (made: Made) => string = (made) => `${made.blob.size} bytes`,
  ) => {
    const started = performance.now();
    const made = await make();
    if (made === null) return null;
    const path = join(outDir, `${file}.pdf`);
    writeFileSync(path, new Uint8Array(await made.blob.arrayBuffer()));
    const ms = Math.round(performance.now() - started);
    console.log(`${path}: ${made.pageCount} pages; ${how(made)}; ${ms} ms`);
    return made;
  };
};

interface Fit {
  readonly fills: ReadonlyArray<number>;
  readonly scale: number;
  readonly tight: boolean;
  readonly carry?: number | string;
  readonly loose?: boolean;
  readonly split?: number | null;
  readonly tries: number;
}

/** How each document in a file was fitted to its pages. */
export const fitted = ({ fits }: { readonly fits: ReadonlyArray<Fit> }) =>
  fits
    .map((f) => {
      const over =
        f.fills.length > 1
          ? ` carry ${f.carry}${f.loose ? " loose" : ""}${f.split == null ? "" : `, split item ${f.split}`}; fills ${f.fills.join("/")}`
          : "";
      return `${f.fills.length}p @ ${f.scale}${f.tight ? " tight" : ""}${over} (${f.tries} renders)`;
    })
    .join(", ");
