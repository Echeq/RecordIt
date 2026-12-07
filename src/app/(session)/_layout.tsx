import { Stack } from "expo-router";

export default function SessionLayout() {
  return (
    <Stack>
      <Stack.Screen name="live" options={{ title: "Live session" }} />
      <Stack.Screen name="study" options={{ title: "Study pack" }} />
    </Stack>
  );
}
