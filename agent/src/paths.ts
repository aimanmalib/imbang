import { join } from "node:path";
import { fileURLToPath } from "node:url";

// IMBANG_ROOT: the bundled server (dist/server.mjs) sets it, since import.meta.url then points at the bundle.
export const ROOT = process.env.IMBANG_ROOT ?? fileURLToPath(new URL("../../", import.meta.url));
/** The secrets file (git-ignored, mode 600). */
export const SECRETS = process.env.IMBANG_SECRETS ?? join(ROOT, "state", "secrets.json");
