import { useState } from "react";
import { Text, View, useWindowDimensions } from "react-native";
import { WebView } from "react-native-webview";
import { teachingBody } from "../teaching-theme";
import { renderFormula } from "./math-core";
export function MathFormula({
  latex,
  display = false,
  fontSize = 18,
  color = "#111827",
}: {
  latex: string;
  display?: boolean;
  fontSize?: number;
  color?: string;
}) {
  const {width:windowWidth}=useWindowDimensions();
  const [height, setHeight] = useState(display ? 70 : Math.ceil(fontSize * 1.65)),
    [failed, setFailed] = useState(false);
  const markup = renderFormula(latex, display);
  if (!markup || failed)
    return (
      <Text style={[teachingBody,{fontSize,color}]} accessibilityLabel="Formula could not be rendered">{latex}</Text>
    );
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>body{margin:0;padding:6px;font-size:${fontSize}px;color:${color};text-align:${display ? "center" : "left"};overflow:auto}math{font-family:serif}</style></head><body>${markup}<script>window.ReactNativeWebView.postMessage(String(document.body.scrollHeight));</script></body></html>`;
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={latex}
      style={{
        height,
        maxWidth: "100%",
        width: display ? "100%" : Math.min(Math.max(120,windowWidth-80),300, Math.max(80, latex.length * 8)),
      }}
    >
      <WebView
        originWhitelist={["about:blank"]}
        source={{ html }}
        style={{ backgroundColor: "transparent" }}
        scrollEnabled={display}
        onShouldStartLoadWithRequest={(r) => r.url === "about:blank"}
        onMessage={(e) => {
          const n = Number(e.nativeEvent.data);
          if (Number.isFinite(n) && n > 0) setHeight(Math.min(1000, n + 8));
        }}
        onError={() => setFailed(true)}
      />
    </View>
  );
}
