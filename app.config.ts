import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "RecordIt",
  slug: "recordit",
  version: "0.1.0",
  orientation: "portrait",
  scheme: "recordit",
  userInterfaceStyle: "automatic",
  ios: {
    supportsTablet: false,
    bundleIdentifier: "net.bingyan.recordit",
  },
  android: {
    package: "net.bingyan.recordit",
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
          "Allow RecordIt to use the microphone to record lectures.",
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
          "Allow RecordIt to use the microphone to capture lectures.",
        speechRecognitionPermission:
          "Allow RecordIt to use speech recognition to transcribe lectures.",
      },
    ],
    "@react-native-ai/apple",
    ["expo-build-properties", {}],
  ],
  extra: {
    mockMode: process.env.EXPO_PUBLIC_MOCK_MODE === "true",
  },
});
