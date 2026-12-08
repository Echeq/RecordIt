import { router } from "expo-router";

import { BottomTabBar, FollowPlaceholder, type TabKey } from "@/ui";

function navigateToTab(key: TabKey): void {
  switch (key) {
    case "schedule":
      router.push("/");
      break;
    case "notes":
      return;
    case "tools":
      router.push("/tools");
      break;
    case "me":
      router.push("/me");
      break;
  }
}

/**
 * Notes tab: a deliberately blank social feed.
 *
 * The MVP has no accounts and no posts yet, so the screen shows one honest
 * placeholder and open space instead of sample content.
 */
export default function NotesScreen() {
  return (
    <FollowPlaceholder
      title="Notes"
      subtitle="Following"
      footer={<BottomTabBar active="notes" onSelect={navigateToTab} />}
    />
  );
}
