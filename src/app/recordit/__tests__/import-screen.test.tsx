import {beforeEach,afterEach,describe,expect,it,jest} from '@jest/globals';
import {render,fireEvent,waitFor} from '@testing-library/react-native';
import {Platform} from 'react-native';
import {createMemoryRepositories} from '@/domain/memory';
import type {Repositories} from '@/domain/repositories';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import ImportScreen from '../import';
let mockRepos:Repositories;
const mockFile = JSON.stringify({session:{...pack.session,title:'中文导数课程',studyPackLanguage:'zh',targetLanguage:'en'},segments:[{id:'calc-05',index:0,startMs:0,endMs:1000,zh:'导数是瞬时变化率。',confidence:1}]});
jest.mock('expo-router',()=>({router:{push:jest.fn()}}));
jest.mock('@/features/study-pack-ui/saved-repositories',()=>({getSavedRepositories:async()=>mockRepos}));
jest.mock('@/features/session-ui/browser-repositories',()=>({getBrowserRepositories:async()=>mockRepos,hasPersistentBrowserStorage:()=>true}));
jest.mock('@/features/study-pack/preferences',()=>({getTeachingMode:()=> 'cloud'}));
jest.mock('expo-document-picker',()=>({getDocumentAsync:async()=>({canceled:false,assets:[{uri:'/mock/transcript.json',name:'calculus.json',size:1000}]})}));
jest.mock('expo-file-system',()=>({File:class {async text(){return mockFile;}create(){}async write(){}},Paths:{document:'/mock'}}));
jest.mock('@/features/transcript-import/transcript-import',()=>({
 ...jest.requireActual<typeof import('@/features/transcript-import/transcript-import')>('@/features/transcript-import/transcript-import'),
 saveImportRun:async()=>{},
}));
const originalFetch=globalThis.fetch;
const originalOS=Platform.OS;
const originalDocument=globalThis.document;
beforeEach(()=>{mockRepos=createMemoryRepositories();Object.defineProperty(Platform,'OS',{value:'web',configurable:true});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{addEventListener:()=>{},removeEventListener:()=>{},createElement:()=>{const picker:any={files:[{name:'calculus.json',size:1000,text:async()=>mockFile}]};picker.click=()=>picker.onchange();return picker;}}});
});
afterEach(()=>{globalThis.fetch=originalFetch;Object.defineProperty(Platform,'OS',{value:originalOS,configurable:true});Object.defineProperty(globalThis,'document',{value:originalDocument,configurable:true});});
describe('import layout and output language end to end with mock cloud',()=>{
 it('shows output language only after selection, keeps diagnostics at the bottom, and sends English despite Chinese file metadata',async()=>{
  let request:any;
  globalThis.fetch=(async(url:unknown,init?:RequestInit)=>{
   if(String(url).endsWith('/health'))return new Response(JSON.stringify({mode:'live'}));
   request=JSON.parse(String(init?.body));
   const ids=request.segments.map((s:any)=>s.id);
   return new Response(JSON.stringify({...pack,session:request.session,courseSummary:{...pack.courseSummary,segmentIds:ids,sections:pack.courseSummary.sections.map(s=>({...s,segmentIds:ids}))}}));
  }) as typeof fetch;
  const view=await render(<ImportScreen/>);
  expect(view.queryByTestId('import-language-section')).toBeNull();
  expect(view.queryByText(/Cloud AI sends/)).toBeNull();
  await fireEvent.press(view.getByTestId('import-choose'));
  await view.findByTestId('import-language-section');
  await fireEvent.press(view.getByRole('tab',{name:'中文'}));
  await fireEvent.press(view.getByRole('tab',{name:'English'}));
  expect(view.getByRole('tab',{name:'English'}).props.accessibilityState.selected).toBe(true);
  const ids=JSON.stringify(view.toJSON());
  expect(ids.indexOf('import-generation-section')).toBeLessThan(ids.indexOf('import-file-section'));
  expect(ids.indexOf('import-file-section')).toBeLessThan(ids.indexOf('import-language-section'));
  expect(ids.indexOf('import-actions')).toBeLessThan(ids.indexOf('import-diagnostic'));
  await fireEvent.press(view.getByTestId('import-generate'));
  await view.findByText('Cloud study pack saved');
  expect(request.session.studyPackLanguage).toBe('en');
  expect(request.segments[0].zh).toBe('导数是瞬时变化率。');
  const [session]=await mockRepos.sessions.listSessions();
  expect(session.studyPackLanguage).toBe('en');
  const saved=await mockRepos.studyPacks.getPack(session.id);
  expect(saved?.content.session).toMatchObject({studyPackLanguage:'en'});
  expect(saved?.content).toMatchObject({courseSummary:{topic:'Derivatives'}});
  await waitFor(()=>expect(saved?.status).toBe('complete'));
 });
});
