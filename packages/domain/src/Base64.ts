// In every browser, in Node and on the Workers; this package knows none of their types.
declare const btoa: (binary: string) => string;
declare const atob: (base64: string) => string;

/** Base64 of `bytes`, in chunks so a large file doesn't overflow the call stack. */
export const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const base64url = (bytes: Uint8Array): string =>
  toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromBase64url = (text: string) =>
  fromBase64(text.replace(/-/g, "+").replace(/_/g, "/"));
