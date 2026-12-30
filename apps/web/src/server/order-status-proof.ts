import { env } from "cloudflare:workers";
import { readOrderStatusProof } from "./order-status-backend.ts";

/** Kept by no cache, out of search engines, and the token is sent to no other site. */
const PRIVATE = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

/** The answer to `/s/<token>/proof/<BOL>`: the picture, or one neutral "not found". */
export const orderStatusProof = async (token: string, despatchNo: string): Promise<Response> => {
  const data = /^[1-9]\d{0,8}$/.test(despatchNo)
    ? await readOrderStatusProof((request) => env.BACKEND.fetch(request), token, Number(despatchNo))
    : null;
  if (data === null) {
    return new Response("This proof of delivery is not available.", {
      status: 404,
      headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(new Uint8Array(data), {
    headers: {
      ...PRIVATE,
      "content-type": "image/jpeg",
      "content-disposition": `inline; filename="proof-of-delivery-${despatchNo}.jpg"`,
    },
  });
};
