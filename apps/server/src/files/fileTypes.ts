/** The first bytes of the types of file that are checked; a `.` stands for any byte. */
const SIGNATURES: Readonly<Record<string, string>> = {
  "application/pdf": "%PDF",
  "image/jpeg": "\xff\xd8\xff",
  "image/png": "\x89PNG\r\n\x1a\n",
  "image/gif": "GIF8",
  "image/webp": "RIFF....WEBP",
};

/** How many of a file's first bytes `looksLike` reads. */
export const SIGNATURE_BYTES = 12;

/** Whether `data` starts as a file of `contentType` does, so a mislabelled one is refused. */
export const looksLike = (contentType: string, data: Uint8Array): boolean =>
  [...(SIGNATURES[contentType] ?? "")].every((c, i) => c === "." || data[i] === c.charCodeAt(0));
