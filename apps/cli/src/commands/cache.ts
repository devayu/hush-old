import { clearCache } from "../cache";
import { configDir } from "../config";

/** `quickie cache clear` (PLAN D3, D6): deletes `<configDir>/cache/` and the keychain item. */
export async function cacheClear(): Promise<number> {
  await clearCache(configDir());
  process.stderr.write("Cleared local cache.\n");
  return 0;
}
