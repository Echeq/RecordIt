import {Text,View} from 'react-native';
import {MathFormula} from './MathFormula';
import {splitMath} from './math-core';
import {teachingBody,teachingHeading,teachingTheme} from '../teaching-theme';

export function TeachingText({text,variant='body'}:{text:string;variant?:'body'|'heading'|'term'}){
 const appearance=variant==='heading'?teachingHeading:teachingBody;
 const color=variant==='heading'?teachingTheme.accent:teachingTheme.text;
 return <View accessibilityRole={variant==='heading'?'header':undefined} style={{minWidth:0,maxWidth:'100%',flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:2}}>
  {splitMath(text).map((part,i)=>part.math?<MathFormula key={i} latex={part.text} display={part.display} fontSize={appearance.fontSize} color={color}/>:<Text key={i} style={[appearance,{flexShrink:1},variant==='term'&&{fontWeight:'600'}]}>{part.text}</Text>)}
 </View>;
}
