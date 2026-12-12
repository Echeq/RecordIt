/// <reference types="node" />
import {readFile} from 'node:fs/promises';
import {createMemoryRepositories} from '@/domain/memory';
import {serializeLecturePack,type LecturePack} from '@/domain/lecturepack-v3';
import {readTeachingRequest} from '@/server/teaching-contracts';
import {runTeachingPack} from './teaching-pipeline';

export type PackExtractMode='local'|'cloud';
export type PackExtractArgs={readonly filePath:string;readonly mode:PackExtractMode}|{readonly error:string};
export interface PackExtractOptions{
 readonly filePath:string;
 readonly mode:PackExtractMode;
 readonly env?:NodeJS.ProcessEnv;
 readonly fetchImpl?:typeof fetch;
 readonly readFile?:(path:string)=>Promise<string>;
}
export interface PackExtractResult{readonly ok:boolean;readonly output:string;readonly exitCode:number;readonly pack?:LecturePack}
export const PACK_EXTRACT_USAGE='Usage: npm run pack:extract -- <transcript.json> [--local]';
export function parsePackExtractArgs(args:readonly string[]):PackExtractArgs{
 let filePath:string|undefined,local=false;
 for(const arg of args){
  if(arg==='--local')local=true;
  else if(arg==='--help'||arg==='-h')return {error:'Run the study-pack Skill on a saved transcript.'};
  else if(arg.startsWith('-'))return {error:`Unknown flag: ${arg}`};
  else if(filePath===undefined)filePath=arg;
  else return {error:`Unexpected argument: ${arg}`};
 }
 return filePath===undefined?{error:'Missing transcript file.'}:{filePath,mode:local?'local':'cloud'};
}

/** The CLI and app share chunking, consent, validation and explicit failure rules. */
export async function runPackExtract(options:PackExtractOptions):Promise<PackExtractResult>{
 try{
  const raw=JSON.parse((await (options.readFile??(path=>readFile(path,'utf8')))(options.filePath)).replace(/^\uFEFF/,''));
  const {studyPackLanguage,...session}=raw.session??{};
  const input=readTeachingRequest({session:{...session,studyPackLanguage:studyPackLanguage??(session.targetLanguage==='zh'?'zh':'en')},segments:raw.segments,consent:{cloudSummary:true}});
  const repos=createMemoryRepositories();
  await repos.sessions.createSession({...input.session,targetLanguage:raw.session.targetLanguage??input.session.studyPackLanguage,status:'stopped',packStatus:'none'});
  for(const segment of input.segments)await repos.segments.upsertSegment({...segment,sessionId:input.session.id,isFinal:true,source:'mock'});
  if(options.mode==='cloud')await repos.consents.createConsent({id:'cli-consent',sessionId:input.session.id,granted:true,scopes:['summary_cloud'],at:Date.now(),policyVersion:'cli-v3'});
  const result=await runTeachingPack({repos,sessionId:input.session.id,mode:options.mode==='local'?'basic':'cloud',baseUrl:(options.env??process.env).RECORDIT_PROXY_URL??'http://127.0.0.1:8080',fetchImpl:options.fetchImpl});
  return {ok:true,output:serializeLecturePack(result.pack),exitCode:0,pack:result.pack};
 }catch(error){return {ok:false,output:error instanceof Error?error.message:String(error),exitCode:1};}
}
