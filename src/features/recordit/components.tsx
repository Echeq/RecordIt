import {useState,type ComponentProps} from 'react';
import {Text,View,Pressable,StyleSheet,useWindowDimensions} from 'react-native';
import {LargeTitle as BaseTitle,PrimaryButton as BaseButton} from '@/ui';
import type {SegmentedTabsProps} from '@/ui/components/SegmentedTabs';
import {teachingBody,teachingTheme} from '@/features/study-pack-ui/teaching-theme';
import {tr,useUiLanguage,setUiLanguage} from './i18n';
export const recorditPage={width:'100%' as const,maxWidth:960,alignSelf:'center' as const,paddingBottom:32};
export function LargeTitle(props:ComponentProps<typeof BaseTitle>&{literalTitle?:boolean}){
  useUiLanguage();const {width}=useWindowDimensions();
  const {literalTitle,...rest}=props;
  return <BaseTitle {...rest} title={literalTitle?props.title:tr(props.title)} subtitle={tr(props.subtitle)} titleStyle={{color:teachingTheme.accent,fontSize:width<400?30:36,lineHeight:width<400?38:44}} subtitleStyle={{fontSize:18,lineHeight:28}}/>;
}
export function PrimaryButton(props:ComponentProps<typeof BaseButton>){
  useUiLanguage();
  return <BaseButton {...props} label={tr(props.label)} accessibilityLabel={tr(props.accessibilityLabel)} style={[{minHeight:48,minWidth:44},props.style]} textStyle={[{fontSize:17,lineHeight:25,textAlign:'center',flexShrink:1},props.textStyle]}/>;
}
/** Wrapping controls keep every choice reachable on narrow screens and with large system text. */
export function SegmentedTabs({items,value,onChange,accessibilityLabel,style,testID,compact=false}:SegmentedTabsProps){
  useUiLanguage();
  return <View accessibilityRole="tablist" accessibilityLabel={tr(accessibilityLabel)} style={[styles.tabs,style]} testID={testID}>
    {items.map(item=><Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={tr(item.label)} accessibilityState={{selected:value===item.key}} testID={`tab-${item.key}`} onPress={()=>onChange(item.key)} style={({pressed})=>[styles.tab,value===item.key&&styles.selected,pressed&&{opacity:0.7}]}>
      <Text style={[styles.tabText,compact&&styles.compact,value===item.key&&{color:teachingTheme.accent}]}>{tr(item.label)}</Text>
    </Pressable>)}
  </View>;
}
export function InterfaceLanguageCard(){
  const language=useUiLanguage();const [failed,setFailed]=useState(false);
  return <View style={styles.language} testID="interface-language-card">
    <Text style={styles.heading}>{tr('Interface language')}</Text>
    <Text style={styles.body}>{tr('Choose the language for RecordIt pages. Your transcript and study-pack language stay separate.')}</Text>
    <SegmentedTabs accessibilityLabel={tr('Interface language')} items={[{key:'en',label:'English'},{key:'zh',label:'中文'}]} value={language} onChange={value=>{void setUiLanguage(value as 'en'|'zh').then(saved=>setFailed(!saved));}}/>
    {failed&&<Text accessibilityRole="alert" style={styles.body}>{tr('Language changed for this session. Device storage is unavailable.')}</Text>}
  </View>;
}
const styles=StyleSheet.create({
  tabs:{flexDirection:'row',flexWrap:'wrap',gap:8,paddingVertical:6},
  tab:{minHeight:48,minWidth:44,maxWidth:'100%',paddingHorizontal:14,paddingVertical:10,borderRadius:12,borderWidth:1,borderColor:'#E5E7EB',justifyContent:'center'},
  selected:{backgroundColor:teachingTheme.wash,borderColor:teachingTheme.border},
  tabText:{fontSize:17,lineHeight:25,fontWeight:'600',color:'#6B7280',flexShrink:1},compact:{fontSize:14,lineHeight:22},
  language:{backgroundColor:'#FFFFFF',padding:20,borderRadius:20,gap:12,marginVertical:16},
  heading:{fontSize:22,lineHeight:30,fontWeight:'700',color:teachingTheme.accent},body:teachingBody,
});
