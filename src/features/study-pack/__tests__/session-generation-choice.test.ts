import {describe,it,expect} from '@jest/globals';
import {createMemoryRepositories} from '@/domain/memory';
import {teachingModeForSession} from '../preferences';
import {createStudyPackPort} from '@/features/session-ui/study-pack-port';
describe('recording generation follows per-session permission after Settings selector removal',()=>{
 it.each([[true,['summary_cloud'],'cloud'],[false,['summary_cloud'],'basic'],[true,['asr'],'basic']] as const)('uses current grant=%s scopes=%s',async(granted,scopes,mode)=>{
  const repos=createMemoryRepositories();await repos.consents.createConsent({id:'consent',sessionId:'lesson',granted,scopes:[...scopes],at:1,policyVersion:'test'});
  expect(await teachingModeForSession(repos,'lesson')).toBe(mode);
 });
 it('runs Basic with no network after explicitly leaving cloud off, independently of live translation',async()=>{
  const repos=createMemoryRepositories();await repos.sessions.createSession({id:'lesson',startedAt:0,endedAt:60000,durationMs:60000,platform:'web',asrEngine:'mock',sourceLanguage:'zh',targetLanguage:'en',studyPackLanguage:'zh',status:'stopped',packStatus:'none'});
  await repos.segments.upsertSegment({id:'s1',sessionId:'lesson',index:0,startMs:0,endMs:60000,zh:'这节课讨论社会角色与情境中的不同期待。',confidence:1,isFinal:true,source:'mock'});
  await repos.consents.createConsent({id:'consent',sessionId:'lesson',granted:true,scopes:['asr'],at:1,policyVersion:'test'});
  const port=createStudyPackPort({repos,teachingMode:id=>teachingModeForSession(repos,id),baseUrl:'http://mock.invalid',fetchImpl:async()=>{throw new Error('Unexpected cloud call');}});
  const result=await port.generate({sessionId:'lesson'});expect(result.generator).toBe('local_extractive');expect(result.pack.provenance.model).toBe('local-basic-v3');
 });
});
