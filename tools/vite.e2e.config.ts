import cloudflare from "@alchemy.run/cloudflare-runtime/vite";
import { mergeConfig } from "vite";
import base from "../apps/web/vite.config.ts";

/**
 * The production build of the website the browser tests run against (`.github/scripts/e2e.sh`,
 * docs/ci.md). Run from apps/web. Deploys and `pnpm dev` don't use it: Alchemy adds this plugin
 * itself there. It lives here, not in apps/web, so that package's dependencies (and so the
 * deployed build) don't change.
 */
export default mergeConfig(base, {
  plugins: [cloudflare({ compatibilityFlags: ["nodejs_compat", "enable_request_signal"] })],
});
