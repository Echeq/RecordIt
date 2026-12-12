import {describe,it,expect} from '@jest/globals';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {validateLecturePack} from '@/domain/lecturepack-v3';
import {parsePackExtractArgs,runPackExtract} from '../cli';
const transcript={session:{...pack.session,targetLanguage:'zh'},segments:[{id:'calc-05',index:0,startMs:0,endMs:1000,zh:'导数表示瞬时变化率。',confidence:1}]};
const read=async()=>JSON.stringify(transcript);
describe('pack:extract uses the shared v3 pipeline',()=>{
 it('parses explicit Basic and default cloud modes',()=>{
  expect(parsePackExtractArgs(['lesson.json'])).toEqual({filePath:'lesson.json',mode:'cloud'});
  expect(parsePackExtractArgs(['--local','lesson.json'])).toEqual({filePath:'lesson.json',mode:'local'});
 });
 it.each([[],['--help'],['--bad'],['one.json','two.json']])('reports invalid arguments %j',(...args)=>{
  expect(parsePackExtractArgs(args)).toHaveProperty('error');
 });
 it('keeps Basic offline and validates its source-based result',async()=>{
  const result=await runPackExtract({filePath:'lesson.json',mode:'local',readFile:read,fetchImpl:(async()=>{throw new Error('offline');}) as typeof fetch});
  expect(result.ok).toBe(true);expect(result.pack?.provenance.generator).toBe('local_extractive');
  expect(validateLecturePack(JSON.parse(result.output),new Set(['calc-05'])).ok).toBe(true);
 });
 it('uses only the configured proxy and v3 endpoint, preserving the selected output language',async()=>{
  const urls:string[]=[];let payload:any;
  const fetchImpl=(async(url,init)=>{
   urls.push(String(url));if(String(url).endsWith('/health'))return new Response(JSON.stringify({ok:true,mode:'live'}));
   payload=JSON.parse(String(init?.body));return new Response(JSON.stringify({...pack,session:payload.session}));
  }) as typeof fetch;
  const result=await runPackExtract({filePath:'lesson.json',mode:'cloud',readFile:read,fetchImpl,env:{NODE_ENV:'test',RECORDIT_PROXY_URL:'http://proxy.test'}});
  expect(result.ok).toBe(true);expect(urls).toEqual(['http://proxy.test/health','http://proxy.test/v1/study-pack/v3']);
  expect(payload.session.studyPackLanguage).toBe('en');expect(payload.consent).toEqual({cloudSummary:true});
  expect(JSON.stringify(payload)).not.toMatch(/apiKey|Authorization/);expect(result.pack?.schemaVersion).toBe('LecturePack JSON v3');
 });
 it('reports cloud failure without generating Basic or retrying the paid request',async()=>{
  let calls=0;const result=await runPackExtract({filePath:'lesson.json',mode:'cloud',readFile:read,fetchImpl:(async(url)=>{calls++;if(String(url).endsWith('/health'))return new Response(JSON.stringify({ok:true,mode:'live'}));throw new Error('upstream unavailable');}) as typeof fetch});
  expect(result.ok).toBe(false);expect(result.pack).toBeUndefined();expect(calls).toBe(2);
 });
 it('reports invalid JSON before contacting the proxy',async()=>{
  let calls=0;const result=await runPackExtract({filePath:'bad.json',mode:'cloud',readFile:async()=>'{',fetchImpl:(async()=>{calls++;throw new Error('not called');}) as typeof fetch});
  expect(result.exitCode).toBe(1);expect(calls).toBe(0);
 });
});
