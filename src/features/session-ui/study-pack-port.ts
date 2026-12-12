import type {LecturePack} from '@/domain/lecturepack-v3';
import type {Repositories} from '@/domain/repositories';
import {runTeachingPack,type TeachingMode} from '@/features/study-pack/teaching-pipeline';
import {removeStudyPack,setLatestStudyPack} from '@/features/study-pack-ui/registry';
import type {StudyPackPort} from './ports';

export interface StudyPackPortOptions {
 readonly repos:Repositories;
 readonly teachingMode:(sessionId:string)=>TeachingMode|Promise<TeachingMode>;
 readonly baseUrl:string;
 readonly fetchImpl?:typeof fetch;
 readonly register?:(pack:LecturePack)=>void;
 readonly unregister?:(sessionId:string)=>void;
}

/** One explicit Cloud v3 / offline Basic pipeline for every recording/import. */
export function createStudyPackPort(options:StudyPackPortOptions):StudyPackPort{
 return {
  async generate({sessionId,isCurrent,signal,onState}){
   const result=await runTeachingPack({repos:options.repos,sessionId,mode:await options.teachingMode(sessionId),baseUrl:options.baseUrl,fetchImpl:options.fetchImpl,isCurrent,signal,onState});
   if(!isCurrent||isCurrent())(options.register??setLatestStudyPack)(result.pack);
   return result;
  },
  discard(sessionId){(options.unregister??removeStudyPack)(sessionId);},
 };
}
