import {afterEach,describe,expect,it} from '@jest/globals';
import {normalizeTeachingOutput} from '../teaching-output';
import {OpenAiProvider} from '../provider';
import {createCredentialStore} from '../credentials';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {validateLecturePackV3,serializeLecturePack} from '@/domain/lecturepack-v3';
const original=globalThis.fetch;
afterEach(()=>{globalThis.fetch=original;});
const input={session:pack.session,segments:[{id:'calc-05',index:0,startMs:0,endMs:1000,zh:'导数定义。本周完成第十页习题。考试时间还未确定。',confidence:1}],consent:{cloudSummary:true as const}};
const provider=()=>new OpenAiProvider(createCredentialStore({apiKey:'mock-only',baseUrl:'https://mock.invalid/v1',chatModel:'mock-model',transcribeModel:'mock-asr'}));
function rich(){return JSON.parse(JSON.stringify({...pack,reminders:[{id:'r1',category:'homework',title:'Exercises',details:'Complete page ten.',tentative:false,segmentIds:['calc-05']}],classroomExamples:[{id:'e1',kind:'example',title:'Derivative',problem:'Find instantaneous change.',given:[],goal:'Compute derivative',method:'Limit',steps:[{explanation:'Take the limit.',basis:'lecture',segmentIds:['calc-05']}],commonMistakes:[],basis:'lecture',segmentIds:['calc-05']}]}));}
function mock(raw:unknown,finish='stop'){
 let calls=0;
 globalThis.fetch=(async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:finish}]}));}) as typeof fetch;
 return ()=>calls;
}
describe('complete provider output contract matrix (mock only)',()=>{
 it('normalizes missing checklists and optional nulls in one call, conservatively marks unqualified reminders',async()=>{
  const raw=rich();delete raw.courseSummary.sections[0].commonMistakes;delete raw.classroomExamples[0].commonMistakes;delete raw.classroomExamples[0].given;delete raw.reminders[0].tentative;
  raw.reminders[0].date=null;raw.reminders[0].percentage=null;raw.classroomExamples[0].formulaLatex=null;raw.classroomExamples[0].steps[0].formulaLatex='';
  const calls=mock(raw);const result=await provider().teachingPack(input);
  expect(result.courseSummary.sections[0].commonMistakes).toEqual([]);
  expect(result.classroomExamples[0].given).toEqual([]);
  expect(result.classroomExamples[0].commonMistakes).toEqual([]);
  expect(result.reminders[0].tentative).toBe(true);
  expect(result.reminders[0].details).toContain('Complete page ten.');
  expect(result.reminders[0].date).toBeUndefined();expect(result.reminders[0].percentage).toBeUndefined();
  expect(validateLecturePackV3(JSON.parse(serializeLecturePack(result)),new Set(['calc-05'])).ok).toBe(true);
  expect(calls()).toBe(1);
 });
 const corruptions:[string,(raw:any)=>void][]=[
 ['missing summary',r=>{delete r.courseSummary;}],['missing overview',r=>{delete r.courseSummary.overview;}],
 ['missing concepts',r=>{delete r.courseSummary.keyConcepts;}],['missing reminders',r=>{delete r.reminders;}],
 ['missing examples',r=>{delete r.classroomExamples;}],['missing explanation',r=>{delete r.courseSummary.sections[0].explanation;}],
 ['bad checklist',r=>{r.courseSummary.sections[0].commonMistakes='none';}],['null checklist',r=>{r.classroomExamples[0].commonMistakes=null;}],
 ['invalid tentative',r=>{r.reminders[0].tentative='false';}],['bad percentage',r=>{r.reminders[0].percentage='20';}],['excess percentage',r=>{r.reminders[0].percentage=101;}],
 ['bad date',r=>{r.reminders[0].date=10;}],['invented source',r=>{r.reminders[0].segmentIds=['invented'];}],
 ['missing source',r=>{delete r.courseSummary.sections[0].segmentIds;}],['duplicate source',r=>{r.courseSummary.segmentIds=['calc-05','calc-05'];}],
['unknown key',r=>{r.extra='invented';}],
 ['bad category',r=>{r.reminders[0].category='deadline';}],['bad basis',r=>{r.classroomExamples[0].basis='source';}],
 ['uncertain example without note',r=>{r.classroomExamples[0].basis='uncertain';}],['empty steps',r=>{r.classroomExamples[0].steps=[];}],
 ['missing step explanation',r=>{delete r.classroomExamples[0].steps[0].explanation;}],['invalid formula type',r=>{r.classroomExamples[0].formulaLatex=5;}],
 ['empty example problem',r=>{r.classroomExamples[0].problem='';}],
 ];
 it.each(corruptions)('rejects %s without retrying or returning a partial pack',async(_name,corrupt)=>{
  const raw=rich();corrupt(raw);const calls=mock(raw);
  await expect(provider().teachingPack(input)).rejects.toThrow('schema validation');expect(calls()).toBe(1);
 });
 it('rejects truncated output even if a partial object parses',async()=>{
  const calls=mock(rich(),'length');await expect(provider().teachingPack(input)).rejects.toThrow('cut off');expect(calls()).toBe(1);
 });
 it('rejects a Chinese answer for English output without a paid retry',async()=>{
  const raw=rich();raw.courseSummary.overview='导数描述瞬时变化率，我们通过研究平均变化率的极限来理解导数。'.repeat(15);
  const calls=mock(raw);await expect(provider().teachingPack(input)).rejects.toMatchObject({code:'output_language_mismatch'});expect(calls()).toBe(1);
 });
 it('accepts a pure formula with no worked-example steps',async()=>{
  const raw=rich();raw.classroomExamples[0].kind='formula';raw.classroomExamples[0].steps=[];
  mock(raw);await expect(provider().teachingPack(input)).resolves.toMatchObject({classroomExamples:[{kind:'formula',steps:[]}]});
 });
 it('preserves explicit confirmed reminders, zero percentages, dates and valid formulas',async()=>{
  const raw=rich();raw.reminders[0].percentage=0;raw.reminders[0].date='next Tuesday';raw.classroomExamples[0].formulaLatex='x^2';raw.classroomExamples[0].finalAnswer='2x';
  mock(raw);const result=await provider().teachingPack(input);expect(result.reminders[0]).toEqual(raw.reminders[0]);expect(result.classroomExamples).toEqual(raw.classroomExamples);
 });
 it('adds a trusted English directive independent of Chinese source and metadata',async()=>{
  let prompt='';globalThis.fetch=(async(_url,init)=>{prompt=JSON.parse(String(init?.body)).messages[0].content;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(pack)},finish_reason:'stop'}]}));}) as typeof fetch;
  await provider().teachingPack(input);
  expect(prompt).toContain('Write every teaching title, explanation, reminder and example in English');
  expect(prompt).not.toContain(input.segments[0].zh);
 });
});


describe('repairs an empty courseSummary.sections exactly once (mock only)',()=>{
 function mockSequence(raws:unknown[]){
  let calls=0;
  globalThis.fetch=(async()=>{const raw=raws[Math.min(calls,raws.length-1)];calls++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:'stop'}]}));}) as typeof fetch;
  return ()=>calls;
 }
 it('retries once and accepts the repaired pack',async()=>{
  const empty=rich();empty.courseSummary.sections=[];
  const calls=mockSequence([empty,rich()]);
  const result=await provider().teachingPack(input);
  expect(result.courseSummary.sections).toHaveLength(1);
  expect(calls()).toBe(2);
 });
 it('rejects with the no-sections message after exactly two calls',async()=>{
  const empty=rich();empty.courseSummary.sections=[];
  const calls=mockSequence([empty,empty]);
  await expect(provider().teachingPack(input)).rejects.toMatchObject({
   status:502,
   code:'invalid_provider_response',
   message:'The AI returned a study pack with no sections. Your transcript is saved; retry, or choose On-device Basic.',
  });
  expect(calls()).toBe(2);
 });
 it('does not retry a different schema failure',async()=>{
  const raw=rich();delete raw.reminders;
  const calls=mockSequence([raw,rich()]);
  await expect(provider().teachingPack(input)).rejects.toThrow('schema validation');
  expect(calls()).toBe(1);
 });
});

describe('provider content IDs (mock transport, unchanged strict schema)',()=>{
 function collisionPack(){
  const raw=rich();
  raw.courseSummary.sections[0].id='shared';
  raw.courseSummary.sections.push({...raw.courseSummary.sections[0],title:'A second explanation'});
  raw.courseSummary.keyConcepts=[
   {id:'shared',term:'Derivative',explanation:'Instantaneous change.',basis:'lecture',segmentIds:['calc-05']},
   {id:'concept-1',term:'Limit',explanation:'A limiting value.',basis:'lecture',segmentIds:['calc-05']},
   {id:'shared',term:'Slope',explanation:'The rate of change.',basis:'lecture',segmentIds:['calc-05']},
  ];
  raw.reminders[0].id='shared';raw.classroomExamples[0].id='shared';
  return raw;
 }
 function entries(raw:any){return [...raw.courseSummary.sections,...raw.courseSummary.keyConcepts,...raw.reminders,...raw.classroomExamples];}
 function withoutIds(raw:any){const copy=JSON.parse(JSON.stringify(raw));for(const item of entries(copy))delete item.id;return copy;}

 it('repairs within-list and cross-list collisions without changing source content or mutating the provider answer',()=>{
  const raw=collisionPack();const before=JSON.parse(JSON.stringify(raw));
  expect(validateLecturePackV3(raw,new Set(['calc-05'])).ok).toBe(false);
  const normalized=normalizeTeachingOutput(raw);const value=normalized.value as typeof raw;
  expect(validateLecturePackV3(value,new Set(['calc-05'])).ok).toBe(true);
  expect(raw).toEqual(before);expect(withoutIds(value)).toEqual(withoutIds(before));
  expect(value.courseSummary.sections[0].id).toBe('shared');
  expect(value.courseSummary.keyConcepts[1].id).toBe('concept-1');
  expect(value.courseSummary.keyConcepts[0].id).not.toBe('concept-1');
  const ids=entries(value).map(item=>item.id);expect(new Set(ids).size).toBe(ids.length);
  expect(normalized.changes).toContain('courseSummary.keyConcepts[2].id');
  expect(normalizeTeachingOutput(value)).toMatchObject({value,defaulted:false,changes:[]});
  expect(normalizeTeachingOutput(raw)).toEqual(normalized);
 });

 it.each(['extract','merge'] as const)('returns valid content with repeated IDs on %s using exactly one model call',async(stage)=>{
  const raw=collisionPack();const calls=mock(raw);const model=provider();
  const result=stage==='extract'?await model.teachingPack(input):await model.teachingMerge({...input,packs:[pack,pack]});
  expect(calls()).toBe(1);expect(validateLecturePackV3(result,new Set(['calc-05'])).ok).toBe(true);
  expect(withoutIds({...result,provenance:raw.provenance})).toEqual(withoutIds(raw));
 });

 it.each([
  ['invented citation',(raw:any)=>{raw.courseSummary.keyConcepts[2].segmentIds=['invented'];}],
  ['bad required ID',(raw:any)=>{raw.reminders[0].id=42;}],
  ['missing required ID',(raw:any)=>{delete raw.reminders[0].id;}],
  ['blank required ID',(raw:any)=>{raw.reminders[0].id='  ';}],
  ['overlong required ID',(raw:any)=>{raw.reminders[0].id='x'.repeat(201);}],
  ['missing explanation',(raw:any)=>{delete raw.courseSummary.keyConcepts[2].explanation;}],
  ['invalid uncertainty',(raw:any)=>{raw.classroomExamples[0].basis='uncertain';}],
 ] as const)('still rejects %s when content IDs collide, without a paid retry',async(_name,corrupt)=>{
  const raw=collisionPack();corrupt(raw);const calls=mock(raw);
  await expect(provider().teachingPack(input)).rejects.toThrow('schema validation');expect(calls()).toBe(1);
 });
});
