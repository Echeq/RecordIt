import {Fragment} from 'react';
import {MathFormula} from './MathFormula';
import {splitMath} from './math-core';
import {teachingBody, teachingHeading, teachingTheme} from '../teaching-theme';

/** Headings and prose share the same safe formula parser and inline layout. */
export function TeachingText({text, variant='body'}:{text:string;variant?:'body'|'heading'|'term'}){
 const heading=variant==='heading';
 const appearance=heading?teachingHeading:teachingBody;
 const color=variant==='heading'?teachingTheme.accent:teachingTheme.text;
 const Element=heading?'h3':'div';
 return <Element style={{margin:0,minWidth:0,maxWidth:'100%',fontSize:appearance.fontSize,lineHeight:`${appearance.lineHeight}px`,fontWeight:variant==='term'?'600':appearance.fontWeight,color,whiteSpace:'pre-wrap',overflowWrap:'anywhere',...(heading?{overflowX:'auto',scrollbarWidth:'none'} as const:{})}}>
  {splitMath(text).map((part,i)=>part.math?<MathFormula key={i} latex={part.text} display={part.display} fontSize={appearance.fontSize} color={color}/>:<Fragment key={i}>{part.text}</Fragment>)}
 </Element>;
}
