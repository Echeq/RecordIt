import { router } from "expo-router";

import { BottomTabBar, FollowPlaceholder, type TabKey } from "@/ui";

function navigateToTab(key: TabKey): void {
  switch (key) {
    case "schedule":
      router.push("/");
      break;
    case "notes":
      router.push("/notes");
      break;
    case "tools":
      router.push("/tools");
      break;
    case "me":
      router.push("/me");
      break;
  }
}

/**
 * Schedule tab: a deliberately blank placeholder.
 *
 * The MVP has no imported timetable and no accounts yet, so the screen shows
 * the same honest placeholder as Notes and open space instead of sample data.
 */
export default function ScheduleScreen() {
  return (
    <FollowPlaceholder
      title="Schedule"
      subtitle="Following"
      footer={<BottomTabBar active="schedule" onSelect={navigateToTab} />}
    />
  );
}
