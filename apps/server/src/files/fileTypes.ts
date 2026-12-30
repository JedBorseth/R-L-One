/** The types of file whose first bytes `looksLike` knows. */
export type CheckedContentType = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";

/** Whether `data` starts with the bytes a file of `contentType` does, so a mislabelled one is refused. */
export const looksLike = (contentType: CheckedContentType, data: Uint8Array): boolean => {
  const starts = (...bytes: ReadonlyArray<number>) => bytes.every((b, i) => data[i] === b);
  switch (contentType) {
    case "application/pdf":
      return starts(0x25, 0x50, 0x44, 0x46); // %PDF
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/webp":
      // RIFF....WEBP
      return (
        starts(0x52, 0x49, 0x46, 0x46) &&
        data[8] === 0x57 &&
        data[9] === 0x45 &&
        data[10] === 0x42 &&
        data[11] === 0x50
      );
  }
};
