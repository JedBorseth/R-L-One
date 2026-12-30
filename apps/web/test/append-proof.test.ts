import { deflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { appendProofs, type ProofPages } from "@/components/invoices/pdf/append-proof";

/** A PDF of `pages` blank letter pages. */
const blank = async (pages: number) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([612, 792]);
  return doc.save();
};

const crc32 = (bytes: Uint8Array) => {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
};
const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
/** A white greyscale PNG. */
const png = (width: number, height: number) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc((width + 1) * height, 0xff);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
};

const sizes = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => [p.getWidth(), p.getHeight()]);

/** One invoice of `pages` pages with `proof` after it. */
const appendProof = async (pages: number, proof: ProofPages) =>
  appendProofs(await blank(pages), [{ pageCount: pages, proof }]);

describe("an invoice with its signed BOL", () => {
  it("puts every page of a scan after the invoice", async () => {
    const made = await appendProof(2, {
      contentType: "application/pdf",
      data: await blank(3),
    });
    expect(made.pageCount).toBe(5);
    expect(await sizes(made.bytes)).toHaveLength(5);
  });

  it("puts a photo on a letter page of its own, turned the way the photo is", async () => {
    const wide = await appendProof(1, {
      contentType: "image/png",
      data: png(200, 100),
    });
    expect(await sizes(wide.bytes)).toEqual([
      [612, 792],
      [792, 612],
    ]);
    const tall = await appendProof(1, {
      contentType: "image/png",
      data: png(100, 200),
    });
    expect((await sizes(tall.bytes))[1]).toEqual([612, 792]);
  });

  it("puts each signed BOL after its own invoice, and names the one it can't read", async () => {
    const photo = { contentType: "image/png", data: png(200, 100) } as const;
    const broken = { contentType: "application/pdf", data: new Uint8Array([1, 2, 3]) } as const;
    // Invoices of 1, 2, 1 and 1 pages: the second has no proof, the third a broken one.
    const made = await appendProofs(await blank(5), [
      { pageCount: 1, proof: photo },
      { pageCount: 2, proof: null },
      { pageCount: 1, proof: broken },
      { pageCount: 1, proof: photo },
    ]);
    expect(made.unread).toEqual([2]);
    expect((await sizes(made.bytes)).map(([width]) => (width === 792 ? "BOL" : "invoice"))).toEqual(
      ["invoice", "BOL", "invoice", "invoice", "invoice", "invoice", "BOL"],
    );
  });
});
