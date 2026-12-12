import {Text} from 'react-native';
import {renderFormula} from './math-core';
import {teachingBody} from '../teaching-theme';
export function MathFormula({latex,display=false,fontSize=18,color}:{latex:string;display?:boolean;fontSize?:number;color?:string}){
 const markup=renderFormula(latex,display);
 return markup?<span role="math" aria-label={latex} style={{display:display?'block':'inline',fontSize,color:color??'inherit',lineHeight:'inherit',verticalAlign:'baseline',textAlign:display?'center':undefined,
  ...(display?{overflowX:'auto',overflowY:'hidden',scrollbarWidth:'none',maxWidth:'100%',padding:'12px 0'}:{overflow:'visible'}),
 }} dangerouslySetInnerHTML={{__html:markup}}/>:<Text style={[teachingBody,{fontSize,color:color??teachingBody.color}]} accessibilityLabel="Formula could not be rendered">{latex}</Text>;
}
