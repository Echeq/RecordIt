import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(session)" options={{ headerShown: false }} />
        <Stack.Screen name="demo" options={{ title: "Demo mode" }} />
      </Stack>
    </SafeAreaProvider>
  );
}
