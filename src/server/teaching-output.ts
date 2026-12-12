type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue => typeof v === "object" && v !== null && !Array.isArray(v);
/** Provider-only compatibility. Never synthesize teaching prose, facts, sources or numbers. */
export function normalizeTeachingOutput(input: unknown): {value: unknown; defaulted: boolean; changes: string[]} {
  if (!object(input)) return {value:input,defaulted:false,changes:[]};
  const changes:string[]=[];
  // Content IDs are local UI keys, not source references. Reserve every original
  // ID before renaming a duplicate so an unvisited, valid ID remains unchanged.
  const sourceSummary=object(input.courseSummary)?input.courseSummary:undefined;
  const contentLists=[sourceSummary?.sections,sourceSummary?.keyConcepts,input.reminders,input.classroomExamples];
  const reserved=new Set<string>(),used=new Set<string>();
  for(const list of contentLists)if(Array.isArray(list))for(const entry of list)
    if(object(entry)&&typeof entry.id==='string')reserved.add(entry.id);
  const contentId=(item:ObjectValue,prefix:string,index:number,path:string)=>{
    const id=item.id;
    // Missing, blank, mistyped and overlong IDs still fail the shared schema.
    if(typeof id!=='string'||!id.trim()||id.length>200)return;
    if(!used.has(id)){used.add(id);return;}
    const base=`${prefix}-${index+1}`;
    let replacement=base,suffix=2;
    while(reserved.has(replacement))replacement=`${base}-${suffix++}`;
    item.id=replacement;reserved.add(replacement);used.add(replacement);
    changes.push(`${path}.id`);
  };
  const map=(value:unknown,fn:(item:ObjectValue,index:number)=>ObjectValue)=>Array.isArray(value)?value.map((item,i)=>object(item)?fn({...item},i):item):value;
  const emptyList=(item:ObjectValue,key:string,path:string)=>{
    if (!Object.prototype.hasOwnProperty.call(item,key)) {item[key]=[];changes.push(`${path}.${key}`);}
  };
  const optional=(item:ObjectValue,keys:string[],path:string)=>{
    for(const key of keys)if(item[key]===null || (typeof item[key]==='string' && !(item[key] as string).trim())) {delete item[key];changes.push(`${path}.${key}`);}
  };
  const summary=object(input.courseSummary)?{...input.courseSummary,
    sections:map(input.courseSummary.sections,(s,i)=>{const path=`courseSummary.sections[${i}]`;contentId(s,'section',i,path);emptyList(s,'commonMistakes',path);return s;}),
    keyConcepts:map(input.courseSummary.keyConcepts,(c,i)=>{contentId(c,'concept',i,`courseSummary.keyConcepts[${i}]`);return c;})}:input.courseSummary;
  const reminders=map(input.reminders,(r,i)=>{
    const path=`reminders[${i}]`;contentId(r,'reminder',i,path);
    if(!Object.prototype.hasOwnProperty.call(r,'tentative')) {r.tentative=true;changes.push(`${path}.tentative`);}
    optional(r,['date','percentage'],path);return r;
  });
  const examples=map(input.classroomExamples,(e,i)=>{
    const path=`classroomExamples[${i}]`;contentId(e,'example',i,path);
    emptyList(e,'commonMistakes',path);emptyList(e,'given',path);
    optional(e,['formulaLatex','finalAnswer','uncertaintyNote'],path);
    e.steps=map(e.steps,(s,j)=>{optional(s,['formulaLatex'],`${path}.steps[${j}]`);return s;});return e;
  });
  return {value:changes.length?{...input,courseSummary:summary,reminders,classroomExamples:examples}:input,defaulted:changes.length>0,changes};
}

/** A narrow compatibility alias for callers outside the provider. */
export const defaultOmittedExampleMistakes = normalizeTeachingOutput;
