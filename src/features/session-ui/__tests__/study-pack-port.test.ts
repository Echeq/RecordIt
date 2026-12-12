import {describe,expect,it} from '@jest/globals';
import {createMemoryRepositories} from '@/domain/memory';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {getStudyPack,clearStudyPackRegistry} from '@/features/study-pack-ui/registry';
import {createStudyPackPort} from '../study-pack-port';

async function setup(consent=true){
 const repos=createMemoryRepositories();
 await repos.sessions.createSession({...pack.session,status:'stopped',targetLanguage:'en',packStatus:'none'});
 await repos.segments.upsertSegment({id:'calc-05',sessionId:pack.session.id,index:0,startMs:0,endMs:1000,zh:'导数表示瞬时变化率。',confidence:1,isFinal:true,source:'mock'});
 if(consent)await repos.consents.createConsent({id:'consent',sessionId:pack.session.id,granted:true,scopes:['summary_cloud'],at:0,policyVersion:'v3'});
 return repos;
}
describe('one recording study-pack pipeline',()=>{
 it('uses v3 cloud generation independently of translation settings',async()=>{
  const repos=await setup();const urls:string[]=[];
  const fetchImpl=(async(url)=>{urls.push(String(url));return new Response(JSON.stringify(String(url).endsWith('/health')?{ok:true,mode:'live'}:pack));}) as typeof fetch;
  const port=createStudyPackPort({repos,baseUrl:'',teachingMode:()=> 'cloud',fetchImpl});
  const result=await port.generate({sessionId:pack.session.id});
  expect(result.pack.schemaVersion).toBe('LecturePack JSON v3');expect(urls).toEqual(['/health','/v1/study-pack/v3']);
 });
 it('preserves an explicit cloud failure and the transcript for manual retry',async()=>{
  const repos=await setup();const fetchImpl=(async(url)=>{if(String(url).endsWith('/health'))return new Response(JSON.stringify({ok:true,mode:'live'}));throw new Error('upstream unavailable');}) as typeof fetch;
  const port=createStudyPackPort({repos,baseUrl:'',teachingMode:()=> 'cloud',fetchImpl});
  await expect(port.generate({sessionId:pack.session.id})).rejects.toThrow();
  expect(await repos.studyPacks.getPack(pack.session.id)).toBeNull();expect(await repos.segments.listSegments(pack.session.id)).toHaveLength(1);
 });
 it('requires consent before the cloud request',async()=>{
  const repos=await setup(false);let calls=0;
  const port=createStudyPackPort({repos,baseUrl:'',teachingMode:()=> 'cloud',fetchImpl:(async()=>{calls++;throw new Error('no call');}) as typeof fetch});
  await expect(port.generate({sessionId:pack.session.id})).rejects.toThrow();expect(calls).toBe(0);
 });
 it('keeps explicit Basic generation offline and registers/discards the result',async()=>{
  clearStudyPackRegistry();const repos=await setup(false);let calls=0;
  const port=createStudyPackPort({repos,baseUrl:'',teachingMode:()=> 'basic',fetchImpl:(async()=>{calls++;throw new Error('offline');}) as typeof fetch});
  const result=await port.generate({sessionId:pack.session.id});expect(result.pack.provenance.generator).toBe('local_extractive');expect(calls).toBe(0);
  expect(getStudyPack(pack.session.id)).toEqual(result.pack);port.discard(pack.session.id);expect(getStudyPack(pack.session.id)).toBeNull();
 });
 it('does not register a superseded run',async()=>{
  clearStudyPackRegistry();const repos=await setup(false);
  const port=createStudyPackPort({repos,baseUrl:'',teachingMode:()=> 'basic'});
  await expect(port.generate({sessionId:pack.session.id,isCurrent:()=>false})).rejects.toThrow();
  expect(getStudyPack(pack.session.id)).toBeNull();
 });
});
