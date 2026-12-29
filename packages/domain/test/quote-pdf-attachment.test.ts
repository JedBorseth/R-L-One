import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { QUOTE_PDF_MAX_BYTES, QuotePdfAttachment } from "../src/Quote.ts";

const decode = Schema.decodeUnknownExit(QuotePdfAttachment);
const base64 = Schema.encodeSync(Schema.Uint8ArrayFromBase64);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const pdfOf = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set(ascii("%PDF-1.7"));
  return bytes;
};

describe("the PDF a quote email attaches", () => {
  it("takes a PDF up to the cap, well under what Microsoft takes inline", () => {
    expect(decode(base64(pdfOf(40_000)))._tag).toBe("Success");
    expect(decode(base64(pdfOf(QUOTE_PDF_MAX_BYTES)))._tag).toBe("Success");
    // Base64 of the largest is still under Graph's 3 MB.
    expect(base64(pdfOf(QUOTE_PDF_MAX_BYTES)).length).toBeLessThan(3 * 1024 * 1024);
  });

  it("refuses anything that isn't a PDF, an empty file and one over the cap", () => {
    expect(decode(base64(ascii("<html>ZZ</html>")))._tag).toBe("Failure");
    expect(decode("")._tag).toBe("Failure");
    expect(decode(base64(pdfOf(QUOTE_PDF_MAX_BYTES + 1)))._tag).toBe("Failure");
  });
});
