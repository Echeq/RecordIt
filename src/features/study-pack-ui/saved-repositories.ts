import { loadImportRuns } from "@/features/transcript-import/transcript-import";
/**
 * The repositories that hold the sessions saved on this device.
 *
 * The browser takes the one repository set the whole page shares, which is
 * persisted in IndexedDB. Native builds open the SQLite database. When the
 * repositories cannot be opened, for example in a test without the native
 * database module, `null` is returned so a screen can show an honest empty
 * state instead of failing.
 */

import { Platform } from "react-native";

import type { Repositories } from "@/domain/repositories";

import { getBrowserRepositories } from "@/features/session-ui/browser-repositories";

/**
 * Returns the repository set with the sessions saved on this device, or `null`
 * when it is unavailable.
 */
export async function getSavedRepositories(): Promise<Repositories | null> {
  try {
    await loadImportRuns();
    if (Platform.OS === "web") {
      return await getBrowserRepositories();
    }
    // Imported only on native so the web bundle never evaluates the SQLite
    // modules.
    const sqlite = await import("@/domain/sqlite");
    const db = await sqlite.openAppDatabase();
    return sqlite.createSqliteRepositories(db);
  } catch {
    // Without a database there is nothing saved to show.
    return null;
  }
}
