import type {TextStyle} from 'react-native';
export const teachingTheme={accent:'#C05616',metadata:'#B94D0A',wash:'#FFF7ED',border:'#FED7AA',text:'#111827'} as const;
export const teachingBody:TextStyle={fontSize:18,lineHeight:28,fontWeight:'400',color:teachingTheme.text};
export const teachingHeading:TextStyle={fontSize:22,lineHeight:30,fontWeight:'700',color:teachingTheme.accent};
