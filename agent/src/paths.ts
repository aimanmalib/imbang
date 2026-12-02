import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The secrets file (git-ignored, mode 600). */
export const SECRETS = process.env.IMBANG_SECRETS ?? join(ROOT, "state", "secrets.json");
