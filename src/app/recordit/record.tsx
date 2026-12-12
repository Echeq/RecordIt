import { LargeTitle, PrimaryButton, SegmentedTabs } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import {
  Screen,
        Card,
  spacing} from "@/ui";
import { decodeLoadingFailure } from "@/features/recordit/loading";
import type { LanguagePair } from "@/features/recordit/pairs";

export default function RecordNowScreen() {
  useUiLanguage();
  const [source, setSource] = useState("zh"),
    [language, setLanguage] = useState("en");
  const params = useLocalSearchParams();
  const error =
    typeof params.error === "string"
      ? decodeLoadingFailure(params.error)
      : undefined;
  return (
    <Screen scroll contentContainerStyle={{width:"100%",maxWidth:960,alignSelf:"center",paddingBottom:32}}>
      <LargeTitle
        title={tr("Record now")}
        subtitle={tr("Choose the classroom language and your own study language.")}
      />
      <View style={{ gap: spacing.lg }}>
        <Card style={{padding:20,gap:12}}>
          <Text style={{fontSize:22,lineHeight:30,fontWeight:"700",color:"#C05616"}}>{tr("Class Language")}</Text>
          <SegmentedTabs
            accessibilityLabel={tr("Class Language")}
            value={source}
            onChange={setSource}
            items={[
              { key: "zh", label: "Chinese-taught class" },
              { key: "en", label: "English-taught class" },
            ]}
          />
        </Card>
        <Card style={{padding:20,gap:12}}>
          <Text style={{fontSize:22,lineHeight:30,fontWeight:"700",color:"#C05616"}}>{tr("Study Pack Language")}</Text>
          <SegmentedTabs
            accessibilityLabel={tr("Study Pack Language")}
            value={language}
            onChange={setLanguage}
            items={[
              { key: "zh", label: "中文" },
              { key: "en", label: "English" },
            ]}
          />
        </Card>
        {error && <Text accessibilityRole="alert">{tr("Error-")}{tr(error)}</Text>}
        <PrimaryButton
          label={tr("Start recording")}
          testID="record-start"
          onPress={() =>
            router.replace({
              pathname: "/recordit/loading",
              params: { pair: `${source}-${language}` as LanguagePair },
            })
          }
        />
        <PrimaryButton
          label={tr("Back to RecordIt")}
          onPress={() => router.replace("/recordit")}
        />
      </View>
    </Screen>
  );
}
