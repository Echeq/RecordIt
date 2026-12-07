import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Two-Lane Live",
  slug: "two-lane-live",
  version: "0.1.0",
  orientation: "portrait",
  scheme: "twolanelive",
  userInterfaceStyle: "automatic",
  ios: {
    supportsTablet: false,
    bundleIdentifier: "net.bingyan.twolanelive",
  },
  android: {
    package: "net.bingyan.twolanelive",
  },
  web: {
    bundler: "metro",
  },
  plugins: [
    "expo-router",
    [
      "expo-audio",
      {
        microphonePermission:
          "Allow Two-Lane Live to use the microphone to record lectures.",
        enableBackgroundRecording: true,
        recordAudioAndroid: true,
      },
    ],
    "expo-sqlite",
    "expo-sharing",
    [
      "expo-speech-recognition",
      {
        microphonePermission:
          "Allow Two-Lane Live to use the microphone to capture lectures.",
        speechRecognitionPermission:
          "Allow Two-Lane Live to use speech recognition to transcribe lectures.",
      },
    ],
    "@react-native-ai/apple",
    ["expo-build-properties", {}],
  ],
  extra: {
    mockMode: process.env.EXPO_PUBLIC_MOCK_MODE === "true",
  },
});
