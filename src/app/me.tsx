import {router} from 'expo-router';
import {View,Text,StyleSheet} from 'react-native';
import {BottomTabBar,Screen,LargeTitle,type TabKey} from '@/ui';
/** Host profile tab; RecordIt is reached exclusively through Tools. */
export default function MeScreen(){
  const select=(key:TabKey)=>{if(key==='tools')router.push('/tools');if(key==='notes')router.push('/notes');if(key==='schedule')router.push('/');};
  return <View style={styles.root}>
    <Screen scroll><LargeTitle title="Me" subtitle="Your campus profile"/><Text style={styles.note}>Profile features are not available yet.</Text></Screen>
    <BottomTabBar active="me" onSelect={select}/>
  </View>;
}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:'#F2F2F7'},note:{fontSize:17,lineHeight:26,color:'#6B7280'}});
