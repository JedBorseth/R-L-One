import { randomUUID } from "node:crypto";

/**
 * A made-up code for a test record: "ZZ", then `prefix`, then random letters and digits,
 * `length` characters in all (tests only use codes starting with ZZ).
 *
 * The random part comes from `crypto.randomUUID`, so two workers starting in the same
 * millisecond still get different codes. The default of 8 suits account codes (at most 10
 * characters, A-Z and 0-9); machine codes are at most 6, so pass 6 for those.
 */
export function testCode(prefix = "", length = 8): string {
  const head = `ZZ${prefix}`;
  const size = length - head.length;
  if (size < 3) throw new Error(`testCode: no room for a random part in ${length} characters`);
  let random = "";
  while (random.length < size) {
    // A UUID holds 122 random bits; its last 20 base-36 digits are close to uniform.
    random += BigInt(`0x${randomUUID().replaceAll("-", "")}`)
      .toString(36)
      .padStart(20, "0")
      .slice(-20);
  }
  return `${head}${random.slice(0, size).toUpperCase()}`;
}
