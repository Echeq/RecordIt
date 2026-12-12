import type {Repositories} from "@/domain/repositories";
import { Platform } from "react-native";
import type { TeachingMode } from "./teaching-pipeline";
let selected: TeachingMode | undefined;
const key = "recordit-study-pack-mode";
export function getTeachingMode(): TeachingMode {
  if (selected) return selected;
  if (Platform.OS === "web") {
    try {
      const value = globalThis.localStorage.getItem(key);
      if (value === "basic" || value === "cloud") return value;
    } catch {}
  }
  return "cloud";
}
export async function saveTeachingMode(mode: TeachingMode) {
  selected = mode;
  if (Platform.OS === "web") {
    globalThis.localStorage.setItem(key, mode);
    return;
  }
  const fs = await import("expo-file-system");
  const file = new fs.File(fs.Paths.document, "study-pack-mode.json");
  file.create({ overwrite: true, intermediates: true });
  await file.write(JSON.stringify({ mode }));
}
export async function loadTeachingMode() {
  if (Platform.OS !== "web") {
    try {
      const fs = await import("expo-file-system");
      const file = new fs.File(fs.Paths.document, "study-pack-mode.json");
      if (file.exists) {
        const value = JSON.parse(await file.text()) as { mode?: unknown };
        if (value.mode === "basic" || value.mode === "cloud")
          selected = value.mode;
      }
    } catch {}
  }
  return getTeachingMode();
}

/** Recording generation follows this session's explicit consent, not a retired global setting. */
export async function teachingModeForSession(repos:Repositories,sessionId:string):Promise<TeachingMode>{
  const consent=await repos.consents.getConsentBySession(sessionId);
  return consent?.granted&&consent.scopes.includes('summary_cloud')?'cloud':'basic';
}
